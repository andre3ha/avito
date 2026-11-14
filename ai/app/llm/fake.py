# Заглушка LLM для тестов и демо-режима (без ключа).
# По ключевым словам выбирает инструмент, после результата пишет ответ по шаблону.

import json
import uuid
from datetime import date, timedelta
from types import SimpleNamespace

DEMO_NOTE = "\n\n_Демо-режим: LLM не подключена, ответ собран по шаблону._"


def call(name, args=None):
    return SimpleNamespace(
        id=f"call_{uuid.uuid4().hex[:8]}",
        type="function",
        function=SimpleNamespace(name=name, arguments=json.dumps(args or {}, ensure_ascii=False)),
    )


def reply(content="", tool_calls=None):
    return SimpleNamespace(content=content, tool_calls=tool_calls or None)


def next_workday(start):
    d = start + timedelta(days=1)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


def next_friday(start):
    days = (4 - start.weekday()) % 7 or 7
    return start + timedelta(days=days)


def has(text, *words):
    return any(w in text for w in words)


def absence_kind(text):
    if "отпуск" in text:
        return "vacation"
    if has(text, "заболел", "болею"):
        return "sick"
    if "сесси" in text:
        return "study"
    return "day_off"


class FakeLLM:
    is_fake = True

    def __init__(self, today=None):
        self.today = today

    async def chat(self, messages, tools=None):
        last = messages[-1]
        if last.get("role") == "tool":
            return self.answer(messages)
        return self.choose_tool((last.get("content") or "").lower())

    # Шаг 1: выбрать инструмент

    def choose_tool(self, text):
        today = self.today or date.today()

        if has(text, "отгул", "отпуск", "отсутств", "сесси", "заболел", "болею", "врач"):
            day = next_friday(today) if "пятниц" in text else next_workday(today)
            return reply(tool_calls=[
                call("search_knowledge", {"query": "отгул срок подачи"}),
                call("create_absence_draft", {
                    "kind": absence_kind(text),
                    "date_from": day.isoformat(),
                    "date_to": day.isoformat(),
                    "comment": "Создано ассистентом по просьбе стажёра",
                }),
            ])

        if has(text, "доступ", "права", "jira", "confluence", "не открывается"):
            return reply(tool_calls=[call("get_required_access")])

        if has(text, "наставник", "не помогло", "оцен", "обратн"):
            return reply(tool_calls=[call("ask_mentor", {
                "question": text[:200],
                "context": "Вопрос передан ассистентом: в базе знаний нет точного ответа.",
            })])

        if has(text, "дальше", "что делать", "с чего начать", "следующ", "чек-лист", "чеклист"):
            return reply(tool_calls=[call("get_next_step")])

        if has(text, "статус", "заявк"):
            return reply(tool_calls=[call("get_my_requests")])

        if has(text, "привет", "здравств", "спасибо"):
            return reply("Привет! Я AI-buddy. Могу оформить отгул, подсказать доступы, показать следующий шаг "
                         "или передать вопрос наставнику." + DEMO_NOTE)

        return reply(tool_calls=[call("search_knowledge", {"query": text[:100]})])

    # Шаг 2: ответить по результатам инструментов

    def answer(self, messages):
        names = {}
        for m in messages:
            for c in m.get("tool_calls") or []:
                names[c["id"]] = c["function"]["name"]

        results = {}
        for m in messages:
            if m.get("role") == "tool":
                try:
                    results[names.get(m["tool_call_id"], "")] = json.loads(m["content"])
                except (json.JSONDecodeError, KeyError):
                    pass

        errors = [r for r in results.values() if isinstance(r, dict) and r.get("error") and r.get("error") != "rag_unavailable"]
        if errors:
            return reply(f"Не получилось: {errors[0].get('message', 'ошибка сервиса')}. "
                         "Можешь попробовать позже или передать вопрос наставнику." + DEMO_NOTE)

        if "create_absence_draft" in results:
            return reply("Отгул подаётся заранее: наставник подтверждает, руководитель одобряет. "
                         "Я подготовил черновик заявки — проверь и нажми «Подтвердить». "
                         "И не забудь заранее предупредить наставника." + DEMO_NOTE)

        if "get_required_access" in results:
            items = results["get_required_access"].get("accesses") or []
            if not items:
                return reply("Не нашёл список доступов для твоего направления. Давай уточним у наставника?" + DEMO_NOTE)
            lines = [
                f"- {a.get('system')} — {a.get('level')}, согласует: {a.get('approver')}"
                + (" (уже запрошен)" if a.get("requested") else "")
                for a in items
            ]
            return reply("Вот что нужно по твоему направлению:\n" + "\n".join(lines) +
                         "\n\nПеред заявкой сверься с наставником. Какой доступ оформить?" + DEMO_NOTE)

        if "get_next_step" in results:
            step = results["get_next_step"]
            title = step.get("title") or step.get("message", "все задачи выполнены")
            return reply(f"Следующий шаг: **{title}**. Когда сделаешь, отметь его в маршруте адаптации." + DEMO_NOTE)

        if "ask_mentor" in results:
            return reply("Подготовил вопрос наставнику с контекстом — проверь и нажми «Подтвердить»." + DEMO_NOTE)

        if "get_my_requests" in results:
            reqs = results["get_my_requests"].get("requests") or []
            if not reqs:
                return reply("У тебя пока нет заявок." + DEMO_NOTE)
            lines = [f"- {r.get('id')}: {r.get('status')}" for r in reqs]
            return reply("Твои заявки:\n" + "\n".join(lines) + DEMO_NOTE)

        if "search_knowledge" in results:
            found = results["search_knowledge"]
            if found.get("found"):
                top = found["results"][0]
                return reply(f"{top.get('content', '')}\n\nИсточник: {top.get('document')} → {top.get('section')}" + DEMO_NOTE)
            return reply("В базе знаний ответа не нашлось. Загляни в Confluence команды "
                         "или давай передам вопрос наставнику." + DEMO_NOTE)

        return reply("Готово." + DEMO_NOTE)
