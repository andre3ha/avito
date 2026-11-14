import json

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.agent import tools
from app.agent.loop import run_agent
from app.api_client import ApiError, api
from app.chat.store import Message, store
from app.llm.client import get_llm

router = APIRouter(prefix="/chat", tags=["chat"])


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: str | None = None


def sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n"


async def require_intern(user_id):
    if not user_id:
        raise HTTPException(401, "Нужен заголовок X-User-ID")
    try:
        me = await api.get_me(user_id)
    except ApiError as exc:
        raise HTTPException(exc.status if exc.status in (401, 403, 404) else 502, exc.message) from exc
    if me.get("role") != "intern":
        raise HTTPException(403, "Чат с AI-buddy доступен только стажёру")
    return me


def get_pending(action_id, user_id):
    try:
        item = store.get_draft(action_id, user_id)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    if not item:
        raise HTTPException(404, "Черновик не найден")
    if item["status"] != "pending":
        raise HTTPException(409, "Черновик уже обработан")
    return item


@router.post("")
async def chat(body: ChatIn, x_user_id=Header(default=None)):
    await require_intern(x_user_id)
    try:
        conv = store.get_or_create(x_user_id, body.conversation_id)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc

    past = store.history_for_llm(conv.id)
    store.add_message(conv.id, Message(role="user", content=body.message))

    try:
        context = await api.get_context(x_user_id)
    except ApiError:
        context = None  # агент сам вызовет get_my_context, если нужно

    async def stream():
        yield sse("conversation", {"conversation_id": conv.id})
        answer, sources, drafts = "", [], []

        async for ev in run_agent(get_llm(), x_user_id, body.message, history=past, context=context):
            name, data = ev["event"], ev["data"]
            if name == "token":
                answer += data["text"]
            elif name == "sources":
                sources = data
            elif name == "action_draft":
                store.save_draft(x_user_id, data)
                drafts.append(data)
            elif name == "done":
                store.add_message(conv.id, Message(role="assistant", content=answer, sources=sources, actions=drafts))
                await api.log_event(x_user_id, "chat.question", body.message[:200])
            yield sse(name, data)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/actions/{action_id}/confirm")
async def confirm(action_id, x_user_id=Header(default=None)):
    await require_intern(x_user_id)
    item = get_pending(action_id, x_user_id)

    result = await tools.confirm_action(item["draft"], x_user_id)
    if "error" in result:
        store.close_draft(action_id, "failed", result)
        raise HTTPException(result.get("status", 400), result.get("message", "Не удалось выполнить действие"))

    store.close_draft(action_id, "confirmed", result)
    await api.log_event(x_user_id, f"chat.action.{item['draft']['type']}", action_id)
    return {"action_id": action_id, **result}


@router.post("/actions/{action_id}/cancel")
async def cancel(action_id, x_user_id=Header(default=None)):
    await require_intern(x_user_id)
    get_pending(action_id, x_user_id)
    store.close_draft(action_id, "cancelled")
    return {"action_id": action_id, "status": "cancelled"}


@router.get("/history")
async def get_history(conversation_id, x_user_id=Header(default=None)):
    await require_intern(x_user_id)
    try:
        conv = store.get(conversation_id, x_user_id)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    if not conv:
        raise HTTPException(404, "Диалог не найден")
    return {"conversation_id": conv.id, "messages": [m.to_dict() for m in conv.messages]}
