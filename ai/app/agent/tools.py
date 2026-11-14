import asyncio
import logging
import uuid

from app.api_client import ApiError, api


def fn(name, description, properties=None, required=None):
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {"type": "object", "properties": properties or {}, "required": required or []},
        },
    }


TOOLS_SCHEMA = [
    fn(
        "get_my_context",
        "Профиль стажёра: направление, команда, наставник, руководитель, HR BP, прогресс, открытые заявки.",
    ),
    fn(
        "get_next_step",
        "Следующая невыполненная задача стажёра по маршруту адаптации. Для вопросов «что делать дальше», «с чего начать».",
    ),
    fn(
        "search_knowledge",
        "Поиск в базе знаний: отгулы, доступы, чек-лист, первая неделя, команда, инструменты, когда обращаться к наставнику. "
        "Используй перед ответом на любой вопрос о правилах и процессах.",
        {"query": {"type": "string", "description": "Короткий поисковый запрос на русском, например «срок подачи отгула»"}},
        ["query"],
    ),
    fn(
        "get_required_access",
        "Какие доступы нужны стажёру по его направлению: система, уровень прав, кто согласует, запрошен ли уже. "
        "Вызывай перед create_access_draft.",
    ),
    fn(
        "create_absence_draft",
        "Создать ЧЕРНОВИК заявки на отсутствие. Отправляется наставнику только после подтверждения стажёром.",
        {
            "kind": {"type": "string", "enum": ["day_off", "vacation", "study", "sick"], "description": "Вид отсутствия"},
            "date_from": {"type": "string", "description": "Дата начала, YYYY-MM-DD"},
            "date_to": {"type": "string", "description": "Дата окончания, YYYY-MM-DD (для одного дня — та же дата)"},
            "comment": {"type": "string", "description": "Короткая причина"},
        },
        ["kind", "date_from", "date_to"],
    ),
    fn(
        "create_access_draft",
        "Создать ЧЕРНОВИК заявки на доступ. Отправляется после подтверждения стажёром. Уровень admin стажёрам не выдаётся.",
        {
            "system": {"type": "string", "description": "Код системы ровно как в get_required_access, например jira, gitlab, confluence"},
            "level": {"type": "string", "enum": ["read", "edit"], "description": "Уровень прав ровно как в get_required_access"},
            "reason": {"type": "string", "description": "Обоснование: зачем нужен доступ"},
        },
        ["system", "level", "reason"],
    ),
    fn(
        "get_my_requests",
        "Заявки стажёра (отгулы и доступы) и их статусы.",
    ),
    fn(
        "ask_mentor",
        "Подготовить ЧЕРНОВИК вопроса наставнику. Отправляется после подтверждения стажёром. "
        "Используй только если ответа нет в базе знаний, стажёр сказал «не помогло» или вопрос про оценку, обратную связь, решения по задаче.",
        {
            "question": {"type": "string", "description": "Что нужно решить, одной-двумя фразами"},
            "context": {"type": "string", "description": "Направление, задача, что спросил стажёр, что ответил ассистент, что уже пробовали, к какому сроку"},
        },
        ["question", "context"],
    ),
]

TOOL_STATUS = {
    "get_my_context": "Смотрю твой профиль…",
    "get_next_step": "Смотрю маршрут адаптации…",
    "search_knowledge": "Ищу в инструкциях…",
    "get_required_access": "Проверяю доступы по направлению…",
    "create_absence_draft": "Готовлю заявку на отсутствие…",
    "create_access_draft": "Готовлю заявку на доступ…",
    "get_my_requests": "Проверяю статусы заявок…",
    "ask_mentor": "Готовлю вопрос наставнику…",
}

KIND_LABELS = {"day_off": "Отгул", "vacation": "Отпуск", "study": "Учёба", "sick": "Болезнь"}
LEVEL_LABELS = {"read": "чтение", "edit": "редактирование"}


# RAG делает ML-2. Пока его нет — поиск возвращает пустой список.
log = logging.getLogger(__name__)

try:
    from app.rag.search import search_knowledge as rag_search_sync
except ImportError:
    rag_search_sync = None


async def rag_search(query, user_id):
    if rag_search_sync is None:
        return []
    return await asyncio.to_thread(rag_search_sync, query, user_id)


async def search_knowledge(user_id, query="", **_):
    try:
        chunks = await rag_search(query, user_id)
    except Exception as exc:
        log.warning("RAG search failed: %s", exc)
        return {"found": False, "error": "rag_unavailable",
                "message": "База знаний сейчас недоступна. Ответь, что не можешь проверить инструкции, и предложи спросить наставника."}
    if not chunks:
        return {"found": False, "message": "В базе знаний ничего не нашлось по этому запросу."}
    # Метрика петли знаний: ответ нашёлся среди ответов наставника, его не пришлось спрашивать снова.
    mentor_hits = [c for c in chunks if c.get("src_code") == "M"]
    if mentor_hits:
        try:
            await api.log_event(user_id, "kb.mentor_answer_found", mentor_hits[0].get("section") or "")
        except Exception as exc:  # noqa: BLE001 — метрика не должна ломать ответ
            log.warning("kb event failed: %s", exc)
    return {
        "found": True,
        "results": [
            {"content": c.get("content"), "document": c.get("doc_title"), "section": c.get("section"), "label": c.get("src_code")}
            for c in chunks
        ],
        "sources": [{"title": c.get("doc_title"), "section": c.get("section")} for c in chunks],
    }


async def create_absence_draft(user_id, kind="day_off", date_from="", date_to="", comment="", **_):
    date_to = date_to or date_from
    req = await api.create_absence_draft(user_id, kind, date_from, date_to, comment)
    period = date_from if date_from == date_to else f"{date_from} — {date_to}"
    label = KIND_LABELS.get(kind, kind)
    return {
        "created": "draft",
        "request": req,
        "action_draft": {
            "action_id": req["id"],
            "type": "absence",
            "summary": f"{label}: {period}",
            "fields": {"Вид": label, "Даты": period, "Комментарий": comment or "—"},
        },
    }


async def create_access_draft(user_id, system="", level="read", reason="", **_):
    req = await api.create_access_draft(user_id, system, level, reason)
    rights = LEVEL_LABELS.get(level, level)
    return {
        "created": "draft",
        "request": req,
        "action_draft": {
            "action_id": req["id"],
            "type": "access",
            "summary": f"Доступ: {system} ({rights})",
            "fields": {"Ресурс": system, "Права": rights, "Обоснование": reason or "—"},
        },
    }


async def ask_mentor(user_id, question="", context="", **_):
    # У бэкенда нет черновиков вопросов: черновик хранится в чате и отправляется при подтверждении.
    return {
        "created": "draft",
        "action_draft": {
            "action_id": f"q-{uuid.uuid4().hex[:8]}",
            "type": "mentor_question",
            "summary": "Вопрос наставнику",
            "fields": {"Вопрос": question, "Контекст": context},
            "payload": {"text": question, "context": context},
        },
    }


async def get_my_context(user_id, **_):
    return await api.get_context(user_id)


async def get_next_step(user_id, **_):
    return await api.get_next_step(user_id)


async def get_required_access(user_id, **_):
    return await api.get_required_access(user_id)


async def get_my_requests(user_id, **_):
    return {"requests": await api.get_requests(user_id)}


HANDLERS = {
    "get_my_context": get_my_context,
    "get_next_step": get_next_step,
    "search_knowledge": search_knowledge,
    "get_required_access": get_required_access,
    "create_absence_draft": create_absence_draft,
    "create_access_draft": create_access_draft,
    "get_my_requests": get_my_requests,
    "ask_mentor": ask_mentor,
}


async def execute_tool(name, args, user_id):
    handler = HANDLERS.get(name)
    if handler is None:
        return {"error": "unknown_tool", "message": f"Инструмент {name} не существует."}
    try:
        return await handler(user_id, **(args or {}))
    except ApiError as exc:
        return exc.to_dict()


async def confirm_action(draft, user_id):
    try:
        if draft["type"] in ("absence", "access"):
            req = await api.submit_request(user_id, draft["type"], draft["action_id"])
            return {"type": draft["type"], "status": req.get("status"), "request": req}
        if draft["type"] == "mentor_question":
            q = await api.ask_mentor(user_id, draft["payload"]["text"], draft["payload"]["context"])
            return {"type": "mentor_question", "status": "sent", "question": q}
        return {"error": "unknown_action", "message": "Неизвестный тип действия."}
    except ApiError as exc:
        return exc.to_dict()
