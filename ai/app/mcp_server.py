"""MCP-сервер AI-buddy: инструменты агента как настоящие MCP-инструменты.

Те же функции, что вызывает встроенный агент чата (app.agent.tools), доступны любому
MCP-клиенту — платформе ИИ-агентов Авито, Claude, MCP Inspector — по Streamable HTTP
на /mcp/. Пользователь передаётся заголовком X-User-ID (в Авито — токеном), а права,
как и в чате, проверяет Go-бэкенд: MCP-клиент не может сделать то, что пользователю нельзя.

Записывающие действия разделены на черновик и подтверждение (create_*_draft → confirm_draft):
MCP-клиент показывает пользователю вызов перед выполнением.
"""
from __future__ import annotations

from typing import Annotated, Any, Literal

from mcp.server.fastmcp import Context, FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import Field

from app.agent import tools
from app.api_client import ApiError, api
from app.proactive import jobs

INSTRUCTIONS = (
    "Инструменты AI-buddy — помощника стажёра Авито: контекст стажёра, маршрут адаптации, "
    "база знаний команды, заявки на отгул и доступы, вопросы наставнику, дайджест и повестка 1:1. "
    "Все вызовы выполняются от имени пользователя из заголовка X-User-ID. Заявки сначала создаются "
    "черновиком (create_*_draft) и отправляются только через confirm_draft после согласия пользователя."
)


def user_of(ctx: Context) -> str:
    request = ctx.request_context.request
    user_id = request.headers.get("x-user-id") if request is not None else None
    if not user_id:
        raise ValueError("Нужен заголовок X-User-ID")
    return user_id


async def call(name: str, args: dict[str, Any], ctx: Context) -> dict[str, Any]:
    return await tools.execute_tool(name, args, user_of(ctx))


def build_mcp() -> FastMCP:
    """Новый экземпляр на каждое приложение: у менеджера сессий MCP один запуск на экземпляр."""
    mcp = FastMCP(
        "ai-buddy",
        instructions=INSTRUCTIONS,
        streamable_http_path="/",
        stateless_http=True,
        json_response=True,
        # Прототип открыт за nginx и в сети docker; в Авито — за шлюзом с авторизацией.
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )

    @mcp.tool(description="Профиль стажёра: направление, команда, наставник, руководитель, HR BP, прогресс, открытые заявки.")
    async def get_my_context(ctx: Context) -> dict:
        return await call("get_my_context", {}, ctx)

    @mcp.tool(description="Следующий невыполненный шаг маршрута адаптации стажёра.")
    async def get_next_step(ctx: Context) -> dict:
        return await call("get_next_step", {}, ctx)

    @mcp.tool(description="Поиск в базе знаний команды (отгулы, доступы, чек-лист, инструменты, ответы наставников). "
                          "Видны только документы, доступные пользователю.")
    async def search_knowledge(query: Annotated[str, Field(description="Короткий запрос на русском")], ctx: Context) -> dict:
        return await call("search_knowledge", {"query": query}, ctx)

    @mcp.tool(description="Доступы, нужные стажёру по направлению: система, уровень, кто согласует, запрошен ли.")
    async def get_required_access(ctx: Context) -> dict:
        return await call("get_required_access", {}, ctx)

    @mcp.tool(description="Заявки стажёра (отгулы и доступы) и их статусы.")
    async def get_my_requests(ctx: Context) -> dict:
        return await call("get_my_requests", {}, ctx)

    @mcp.tool(description="Создать ЧЕРНОВИК заявки на отсутствие. Отправляется только через confirm_draft.")
    async def create_absence_draft(
        kind: Literal["day_off", "vacation", "study"],
        date_from: Annotated[str, Field(description="Дата начала, YYYY-MM-DD")],
        date_to: Annotated[str, Field(description="Дата окончания, YYYY-MM-DD; для одного дня — та же")],
        ctx: Context,
        comment: str = "",
    ) -> dict:
        return await call("create_absence_draft", {"kind": kind, "date_from": date_from,
                                                   "date_to": date_to, "comment": comment}, ctx)

    @mcp.tool(description="Создать ЧЕРНОВИК заявки на доступ: system и level — как в get_required_access. "
                          "Отправляется только через confirm_draft.")
    async def create_access_draft(system: str, level: Literal["read", "edit"], reason: str, ctx: Context) -> dict:
        return await call("create_access_draft", {"system": system, "level": level, "reason": reason}, ctx)

    @mcp.tool(description="Отправить черновик заявки наставнику после явного согласия пользователя.")
    async def confirm_draft(draft_type: Literal["absence", "access"],
                            request_id: Annotated[str, Field(description="id из create_*_draft, например ABS-1a2b3c4d")],
                            ctx: Context) -> dict:
        try:
            req = await api.submit_request(user_of(ctx), draft_type, request_id)
        except ApiError as exc:
            return exc.to_dict()
        return {"status": (req or {}).get("status"), "request": req}

    @mcp.tool(description="Отправить вопрос наставнику с контекстом. Только если ответа нет в базе знаний "
                          "или вопрос про оценку и обратную связь.")
    async def send_question_to_mentor(question: str, context: str, ctx: Context) -> dict:
        try:
            q = await api.ask_mentor(user_of(ctx), question, context)
        except ApiError as exc:
            return exc.to_dict()
        return {"status": "sent", "question": q}

    @mcp.tool(description="Утренний дайджест стажёра: шаг в фокусе, просрочки, заявки, встречи. Не отправляет уведомление.")
    async def get_morning_digest(ctx: Context) -> dict:
        try:
            return await jobs.morning_digest(user_of(ctx), send=False)
        except ApiError as exc:
            return exc.to_dict()

    @mcp.tool(description="Повестка к 1:1 для наставника по каждому его стажёру. Не отправляет уведомление.")
    async def get_one_on_one_agenda(ctx: Context) -> dict:
        try:
            res = await jobs.mentor_agenda(user_of(ctx), send=False)
        except ApiError as exc:
            return exc.to_dict()
        return res or {"error": "no_trainees", "message": "У пользователя нет стажёров"}

    return mcp
