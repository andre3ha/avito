"""ИИ-крон: дайджест, напоминание о просрочке, повестка 1:1, расписание и ручки."""
import asyncio
from datetime import date, datetime, time, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.api_client import ApiError
from app.config import settings
from app.proactive import jobs, router as proactive_router, scheduler

NOW = datetime(2026, 11, 14, 6, 0, tzinfo=timezone.utc)
TODAY = NOW.date()


def run(coro):
    return asyncio.run(coro)


# ---------- даты, сроки, просрочки ----------

@pytest.mark.parametrize("raw,expected", [
    ("2026-11-13 11:58:09+00", datetime(2026, 11, 13, 11, 58, 9, tzinfo=timezone.utc)),
    ("2026-11-13T11:58:09Z", datetime(2026, 11, 13, 11, 58, 9, tzinfo=timezone.utc)),
    ("2026-11-13T11:58:09", datetime(2026, 11, 13, 11, 58, 9, tzinfo=timezone.utc)),
    ("не дата", None), (None, None),
])
def test_parse_dt(raw, expected):
    assert jobs.parse_dt(raw) == expected


def test_due_dates_and_overdue_order():
    start = date(2026, 11, 4)
    assert jobs.due_date(start, "W1") == date(2026, 11, 11)
    assert jobs.due_date(start, "AFTER_M3") is None and jobs.due_date(None, "W1") is None
    tasks = [
        {"title": "Доступы", "when": "W1", "status": "pending"},          # срок 11.11 — 3 дня
        {"title": "Сервис", "when": "W1", "status": "returned"},         # тоже просрочен, вернули
        {"title": "Конспект", "when": "W1", "status": "done_by_intern"},  # сделан — не просрочка
        {"title": "CI/CD", "when": "W2", "status": "pending"},           # срок 18.11 — ещё нет
        {"title": "Курс", "when": "W1", "status": "confirmed"},
    ]
    over = jobs.overdue_tasks(tasks, start, TODAY)
    assert [t["title"] for t in over] == ["Доступы", "Сервис"]
    assert over[0]["days"] == 3 and over[1]["returned"] is True


def test_request_label_and_plural():
    assert jobs.request_label({"type": "absences", "fields": {"kind": "day_off", "date_from": "2026-11-27", "date_to": "2026-11-28"}}) == "Отгул 27.11–28.11"
    assert jobs.request_label({"type": "absences", "fields": {"kind": "vacation", "date_from": "2026-12-01"}}) == "Отпуск 01.12"
    assert jobs.request_label({"type": "access-requests", "fields": {"system": "gitlab", "level": "edit"}}) == "Доступ Gitlab (редактирование)"
    assert [jobs.days_ago(n) for n in (1, 3, 5, 11, 21)] == ["1 день", "3 дня", "5 дней", "11 дней", "21 день"]


# ---------- шаблоны ----------

FACTS = {
    "first_name": "Александр", "day_no": 11, "done": 8, "total": 16,
    "next_task": {"title": "Изучить архитектуру сервиса", "when": "W2"},
    "overdue": [{"title": "Доступы", "when": "W1", "due": date(2026, 11, 11), "days": 3, "returned": False}],
    "returned": ["Поднять сервис"], "waiting": ["Конспект"],
    "requests": [{"id": "ABS-1", "label": "Отгул 27.11", "status": "у руководителя"}],
    "meetings": [{"when": "сегодня в 11:00", "title": "Встреча 1:1"}],
    "answers": ["Как поднять catalog-api?"], "mentor_first": "Мария",
}


def test_digest_template_has_every_fact():
    text = jobs.digest_template(FACTS)
    for part in ("Доброе утро, Александр", "11-й день", "8 из 16", "«Изучить архитектуру сервиса» (2-я неделя)",
                 "срок был 11.11, 3 дня назад", "Вернули на доработку", "1 шаг", "ABS-1", "сегодня в 11:00",
                 "Ответ от наставника (Мария)", "Спросить AI"):
        assert part in text, part


def test_overdue_and_agenda_templates():
    assert "срок был 11.11" in jobs.overdue_template(FACTS)
    trainee = {"name": "Дарья", "track": "frontend", "done": 2, "total": 14,
               "questions": [{"text": "Как запустить сторибук?", "answered": False}],
               "waiting": ["Конспект"], "overdue": FACTS["overdue"],
               "requests": [{"id": "ACC-1", "label": "Доступ Jira (чтение)", "status": "у наставника"}]}
    calm = dict(trainee, name="Илья", questions=[], waiting=[], overdue=[], requests=[])
    text = jobs.agenda_template([trainee, calm])
    assert "### Дарья · frontend · 2 из 14" in text and "(без ответа)" in text and "ACC-1" in text
    assert "ответить на открытые вопросы" in text and "проверить и подтвердить" in text
    assert "### Илья" in text and "обратная связь по первой задаче" in text


# ---------- текст от модели и запасной шаблон ----------

def test_compose_demo_llm_success_failure_and_empty(monkeypatch):
    monkeypatch.setattr(jobs, "proactive_llm", lambda: SimpleNamespace(is_fake=True))
    assert run(jobs.compose("digest", "шаблон")) == ("шаблон", "template")

    llm = SimpleNamespace(is_fake=False, chat=AsyncMock(return_value=SimpleNamespace(content=" **Привет!** ")))
    monkeypatch.setattr(jobs, "proactive_llm", lambda: llm)
    assert run(jobs.compose("agenda", "факты")) == ("**Привет!**", "llm")
    sent = llm.chat.await_args.args[0]
    assert sent[0]["role"] == "system" and "Ничего не выдумывай" in sent[0]["content"] and sent[1]["content"] == "факты"

    llm.chat = AsyncMock(side_effect=RuntimeError("timeout"))
    assert run(jobs.compose("digest", "шаблон")) == ("шаблон", "template")
    llm.chat = AsyncMock(return_value=SimpleNamespace(content="   "))
    assert run(jobs.compose("overdue", "шаблон")) == ("шаблон", "template")
    llm.chat = AsyncMock(return_value=SimpleNamespace(content="я" * (jobs.MAX_TEXT + 1)))
    assert run(jobs.compose("digest", "шаблон")) == ("шаблон", "template")


# ---------- задания на поддельном бэкенде ----------

CONTEXT = {
    "user": {"id": "intern-1", "name": "Александр Смирнов", "start_date": "2026-11-04"},
    "mentor": {"name": "Мария Кузнецова"}, "tasks_done": 8, "tasks_total": 16,
    "next_task": {"title": "Изучить архитектуру", "when": "W2"},
    "requests": [
        {"id": "ABS-1", "type": "absences", "status": "mentor_confirmed", "fields": {"kind": "day_off", "date_from": "2026-11-27", "date_to": "2026-11-27"}, "history": []},
        {"id": "ABS-2", "type": "absences", "status": "issued", "fields": {"kind": "day_off", "date_from": "2026-11-13"}, "history": [{"at": "2026-11-13T20:00:00Z"}]},
        {"id": "ABS-3", "type": "absences", "status": "issued", "fields": {"kind": "day_off", "date_from": "2026-11-05"}, "history": [{"at": "2026-11-05T10:00:00Z"}]},
    ],
}
TASKS = [{"title": "Конспект", "when": "W1", "order": 1, "status": "done_by_intern"},
         {"title": "CI/CD", "when": "W2", "order": 1, "status": "pending"},
         {"title": "Доступы", "when": "W1", "order": 2, "status": "pending"}]


@pytest.fixture
def backend(monkeypatch):
    a = jobs.api
    monkeypatch.setattr(jobs, "proactive_llm", lambda: SimpleNamespace(is_fake=True))
    for name, value in {
        "get_context": CONTEXT, "get_tasks": TASKS,
        "get_calendar": [{"title": "Встреча 1:1", "starts_at": "2026-11-14 08:00:00+00"},
                         {"title": "Старая", "starts_at": "2026-11-01 08:00:00+00"}],
        "get_questions": [{"text": "Как поднять catalog-api?", "answer": "make up", "answered_at": "2026-11-13T18:00:00Z"},
                          {"text": "Старый", "answer": "да", "answered_at": "2026-11-01T18:00:00Z"}],
        "add_notification": {"created": True},
        "get_trainees": [{"id": "intern-1", "name": "Александр", "track": "backend-go", "start_date": "2026-11-04", "Done": 8, "Total": 16}],
        "get_trainee": {"tasks": TASKS, "requests": [{"id": "ABS-1", "type": "absences", "status": "submitted", "fields": {"kind": "day_off", "date_from": "2026-11-27"}}]},
        "get_mentor_questions": [{"intern_id": "intern-1", "text": "Как меня оценят?", "created_at": "2026-11-12T10:00:00Z"},
                                 {"intern_id": "intern-1", "text": "Древний", "created_at": "2026-10-01T10:00:00Z", "answer": "x"}],
        "get_all_trainees": [{"id": "intern-1", "mentor_id": "mentor-1"}, {"id": "intern-2", "mentor_id": "mentor-1"}],
    }.items():
        monkeypatch.setattr(a, name, AsyncMock(return_value=value))
    return a


def test_morning_digest_collects_facts_and_sends(backend):
    res = run(jobs.morning_digest("intern-1", today=TODAY, now=NOW))
    text = res["text"]
    assert res["sent"] and res["source"] == "template"
    assert "11-й день" in text and "«Доступы» — срок был 11.11" in text
    assert "В фокусе сегодня:** «Доступы»" in text  # первый невыполненный, а не «ждёт подтверждения»
    assert "ABS-1" in text and "у руководителя" in text      # открытая заявка
    assert "ABS-2" in text and "ABS-3" not in text            # свежая оформленная — да, старая — нет
    assert "сегодня в 08:00" in text and "Старая" not in text
    assert "Как поднять catalog-api?" in text and "Старый" not in text
    backend.add_notification.assert_awaited_once_with("intern-1", "ai.digest", text, once_per_day=False)


def test_digest_without_send_and_overdue_reminder(backend):
    assert run(jobs.morning_digest("intern-1", today=TODAY, now=NOW, send=False))["sent"] is False
    backend.add_notification.assert_not_awaited()
    res = run(jobs.overdue_reminder("intern-1", today=TODAY, now=NOW))
    assert res["kind"] == "overdue" and "Доступы" in res["text"]
    backend.add_notification.assert_awaited_once()
    assert backend.add_notification.await_args.kwargs["once_per_day"] is True
    # нет просрочек — нет напоминания
    assert run(jobs.overdue_reminder("intern-1", today=date(2026, 11, 5), now=NOW)) is None


def test_mentor_agenda(backend):
    res = run(jobs.mentor_agenda("mentor-1", today=TODAY, now=NOW))
    assert "### Александр" in res["text"] and "«Как меня оценят?» (без ответа)" in res["text"]
    assert "Древний" not in res["text"] and "«Конспект»" in res["text"] and "ABS-1" in res["text"]
    backend.get_trainees.return_value = []
    assert run(jobs.mentor_agenda("mentor-1", today=TODAY, now=NOW)) is None


def test_run_job_counts_and_targets(backend, monkeypatch):
    stats = run(jobs.run_job("agenda", "hr-1", today=TODAY, now=NOW))
    assert stats == {"job": "agenda", "users": 1, "sent": 1, "skipped": 0, "errors": 0}  # один наставник на двоих
    backend.add_notification.return_value = {"created": False}  # уже отправляли сегодня
    assert run(jobs.run_job("digest", "hr-1", today=TODAY, now=NOW))["skipped"] == 2

    async def flaky(uid, **kw):
        if uid == "intern-2":
            raise ApiError(503, "backend_unavailable", "нет")
        return None
    monkeypatch.setattr(jobs, "overdue_reminder", flaky)
    assert run(jobs.run_job("overdue", "hr-1", today=TODAY, now=NOW)) == {"job": "overdue", "users": 2, "sent": 0, "skipped": 1, "errors": 1}
    with pytest.raises(ValueError):
        run(jobs.run_job("nope", "hr-1"))


# ---------- расписание ----------

def test_schedule_due_jobs(monkeypatch):
    monkeypatch.setattr(settings, "CRON_AGENDA_WEEKDAYS", [4])
    plan = scheduler.schedule()
    assert plan["digest"][0] == time(9, 0) and plan["agenda"][1] == [4]
    thu = datetime(2026, 11, 19, 9, 45)
    assert scheduler.due_jobs(thu, {}, plan) == ["digest", "agenda"]           # 10:00 для просрочек ещё не наступило
    assert scheduler.due_jobs(thu, {"digest": "2026-11-19"}, plan) == ["agenda"]
    sat = datetime(2026, 11, 21, 12, 0)
    assert scheduler.due_jobs(sat, {}, plan) == ["overdue"]                    # в выходные только просрочки
    with pytest.raises(ValueError):
        scheduler.parse_hhmm("девять")


def test_scheduler_loop_runs_due_job_once(monkeypatch):
    calls = []

    async def fake_run(job, hr, today=None):
        calls.append(job)
        if job == "overdue":
            raise RuntimeError("сбой не останавливает планировщик")

    async def stop(_):
        raise asyncio.CancelledError
    monkeypatch.setattr(scheduler, "run_job", fake_run)
    monkeypatch.setattr(scheduler, "schedule", lambda: {"digest": (time(0, 0), list(range(1, 8))),
                                                        "overdue": (time(0, 0), list(range(1, 8)))})
    monkeypatch.setattr(scheduler.asyncio, "sleep", stop)
    with pytest.raises(asyncio.CancelledError):
        run(scheduler.scheduler_loop())
    assert calls == ["digest", "overdue"]


# ---------- HTTP-ручки ----------

@pytest.fixture
def client(monkeypatch):
    from app.main import app
    roles = {"intern-1": "intern", "mentor-1": "mentor"}

    async def get_me(uid):
        if uid not in roles:
            raise ApiError(401, "unauthorized", "нет такого пользователя")
        return {"id": uid, "role": roles[uid]}
    monkeypatch.setattr(proactive_router.api, "get_me", get_me)
    return TestClient(app)


def test_digest_and_agenda_endpoints(client, monkeypatch):
    monkeypatch.setattr(jobs, "morning_digest", AsyncMock(return_value={"kind": "digest", "text": "ok"}))
    monkeypatch.setattr(jobs, "mentor_agenda", AsyncMock(return_value={"kind": "agenda", "text": "ok"}))
    assert client.post("/proactive/digest").status_code == 401
    assert client.post("/proactive/digest", headers={"X-User-ID": "ghost"}).status_code == 401
    assert client.post("/proactive/digest", headers={"X-User-ID": "mentor-1"}).status_code == 403
    assert client.post("/proactive/digest", headers={"X-User-ID": "intern-1"}).json()["kind"] == "digest"
    assert client.post("/proactive/agenda", headers={"X-User-ID": "intern-1"}).status_code == 403
    assert client.post("/proactive/agenda", headers={"X-User-ID": "mentor-1"}).json()["kind"] == "agenda"
    jobs.mentor_agenda.return_value = None
    assert client.post("/proactive/agenda", headers={"X-User-ID": "mentor-1"}).status_code == 404
    jobs.morning_digest.side_effect = ApiError(503, "backend_unavailable", "Бэкенд недоступен")
    assert client.post("/proactive/digest", headers={"X-User-ID": "intern-1"}).status_code == 502
    jobs.mentor_agenda.side_effect = ApiError(403, "forbidden", "нет прав")
    assert client.post("/proactive/agenda", headers={"X-User-ID": "mentor-1"}).status_code == 403


def test_run_endpoint_requires_token(client, monkeypatch):
    monkeypatch.setattr(jobs, "run_job", AsyncMock(return_value={"job": "digest", "sent": 3}))
    monkeypatch.setattr(settings, "CRON_TOKEN", "")
    assert client.post("/proactive/run/digest", headers={"X-Cron-Token": "x"}).status_code == 403
    monkeypatch.setattr(settings, "CRON_TOKEN", "s3cret")
    assert client.post("/proactive/run/digest").status_code == 403
    assert client.post("/proactive/run/digest", headers={"X-Cron-Token": "wrong"}).status_code == 403
    assert client.post("/proactive/run/nope", headers={"X-Cron-Token": "s3cret"}).status_code == 404
    assert client.post("/proactive/run/digest", headers={"X-Cron-Token": "s3cret"}).json()["sent"] == 3
    jobs.run_job.side_effect = ApiError(500, "internal", "упал")
    assert client.post("/proactive/run/agenda", headers={"X-Cron-Token": "s3cret"}).status_code == 502


def test_proactive_llm_uses_fast_model_with_chat_fallbacks(monkeypatch):
    monkeypatch.setattr(jobs, "_proactive_llm", None)
    monkeypatch.setattr(jobs, "get_llm", lambda: SimpleNamespace(is_fake=True))
    assert jobs.proactive_llm().is_fake  # демо-режим — заглушка чата
    monkeypatch.setattr(jobs, "get_llm", lambda: SimpleNamespace(is_fake=False))
    monkeypatch.setattr(settings, "PROACTIVE_LLM_MODEL", "google/gemini-3-flash-preview")
    monkeypatch.setattr(settings, "LLM_MODEL", "deepseek/deepseek-v4-flash")
    monkeypatch.setattr(settings, "LLM_FALLBACK_MODELS", ["anthropic/claude-haiku-5.5", "google/gemini-3-flash-preview"])
    monkeypatch.setattr(settings, "LLM_API_KEY", "sk-test")
    client = jobs.proactive_llm()
    assert client.models == ["google/gemini-3-flash-preview", "deepseek/deepseek-v4-flash", "anthropic/claude-haiku-5.5"]
    assert jobs.proactive_llm() is client  # один клиент на процесс
