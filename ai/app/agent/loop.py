import json
import logging

from app.agent import tools
from app.agent.prompt import build_system_prompt

log = logging.getLogger(__name__)

MAX_STEPS = 5
HISTORY_LIMIT = 20
FALLBACK_ANSWER = (
    "Не получилось довести ответ до конца. Попробуй переформулировать вопрос "
    "или давай передам его наставнику."
)


def event(name, data):
    return {"event": name, "data": data}


def parse_args(raw):
    try:
        args = json.loads(raw or "{}")
        return args if isinstance(args, dict) else {}
    except json.JSONDecodeError:
        return {}


def chunks(text, size=40):
    return [text[i:i + size] for i in range(0, len(text), size)] or [""]


def finish(text, sources, drafts, **info):
    for part in chunks(text):
        yield event("token", {"text": part})
    if sources:
        yield event("sources", sources)
    for draft in drafts:
        yield event("action_draft", draft)
    yield event("done", {"answer": text, **info})


async def run_agent(llm, user_id, message, history=None, context=None, max_steps=MAX_STEPS):
    messages = [
        {"role": "system", "content": build_system_prompt(context)},
        *(history or [])[-HISTORY_LIMIT:],
        {"role": "user", "content": message},
    ]
    sources = []
    drafts = []

    for step in range(max_steps):
        try:
            response = await llm.chat(messages=messages, tools=tools.TOOLS_SCHEMA)
        except Exception as exc:
            log.exception("LLM error")
            yield event("error", {"code": "llm_unavailable", "message": "Модель сейчас не отвечает.", "retry": True, "detail": str(exc)})
            yield event("done", {})
            return

        tool_calls = response.tool_calls or []

        if not tool_calls:
            text = (response.content or "").strip() or FALLBACK_ANSWER
            for e in finish(text, sources, drafts, steps=step + 1):
                yield e
            return

        messages.append({
            "role": "assistant",
            "content": response.content or "",
            "tool_calls": [
                {"id": c.id, "type": "function",
                 "function": {"name": c.function.name, "arguments": c.function.arguments or "{}"}}
                for c in tool_calls
            ],
        })

        for call in tool_calls:
            name = call.function.name
            yield event("status", {"text": tools.TOOL_STATUS.get(name, "Работаю над запросом…"), "tool": name})
            try:
                result = await tools.execute_tool(name, parse_args(call.function.arguments), user_id)
            except Exception as exc:
                log.exception("Tool %s failed", name)
                result = {"error": "tool_failed", "message": str(exc)}
            sources.extend(result.get("sources") or [])
            if result.get("action_draft"):
                drafts.append(result["action_draft"])
            messages.append({"role": "tool", "tool_call_id": call.id,
                             "content": json.dumps(result, ensure_ascii=False, default=str)})

    for e in finish(FALLBACK_ANSWER, sources, drafts, steps=max_steps, limit_reached=True):
        yield e
