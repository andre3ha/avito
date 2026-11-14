"""Проактивность AI-buddy: задания для ИИ-крона.

Три задания:
- digest  — утренний дайджест стажёру: шаг в фокусе, просрочки, заявки, встречи, ответы наставника;
- overdue — напоминание стажёру о просроченных шагах маршрута;
- agenda  — повестка к 1:1 для наставника по каждому стажёру: вопросы за неделю, шаги
            на подтверждение, просрочки, заявки.

Факты собирает код из бэкенда (от имени пользователя, права проверяет бэкенд).
Модель только переписывает их в короткое сообщение; если она недоступна или включён
демо-режим, уходит шаблон из тех же фактов. Готовый текст кладётся пользователю
уведомлением через POST /me/notifications.
"""
from __future__ import annotations

import logging
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

from app.api_client import ApiError, api
from app.config import settings
from app.llm.client import LLMClient, get_llm

log = logging.getLogger(__name__)

# Срок этапа маршрута относительно начала стажировки, в днях.
WHEN_DAYS = {"W1": 7, "W2": 14, "W3": 21, "W4": 28, "M1": 30, "M2": 60, "M3": 90}
WHEN_LABEL = {"W1": "1-я неделя", "W2": "2-я неделя", "W3": "3-я неделя", "W4": "4-я неделя",
              "M1": "1-й месяц", "M2": "2-й месяц", "M3": "3-й месяц", "AFTER_M3": "после 3 месяцев"}
REQUEST_STATUS = {"submitted": "у наставника", "mentor_confirmed": "у руководителя",
                  "returned": "возвращена на доработку", "approved": "согласована",
                  "issued": "оформлена", "rejected": "отклонена"}
OPEN_REQUESTS = ("submitted", "mentor_confirmed", "returned")
KIND = {"day_off": "Отгул", "vacation": "Отпуск", "study": "Учёба", "sick": "Отсутствие"}
LEVEL = {"read": "чтение", "edit": "редактирование"}
MAX_TEXT = 4000

JOBS = ("digest", "overdue", "agenda")
WHEN_ORDER = ["W1", "W2", "W3", "W4", "M1", "M2", "M3", "AFTER_M3"]


# ---------- даты и факты ----------

def parse_dt(value: str | None) -> datetime | None:
    """Время из бэкенда: ISO (2026-11-13T11:58:09Z) или вывод PostgreSQL (2026-11-13 11:58:09+00)."""
    if not value:
        return None
    text = str(value).strip().replace(" ", "T", 1).replace("Z", "+00:00")
    if re.search(r"[+-]\d\d$", text):  # смещение без минут: +00 → +00:00
        text += ":00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def parse_day(value: str | None) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


def ddmm(d: date) -> str:
    return d.strftime("%d.%m")


def due_date(start: date | None, when: str | None) -> date | None:
    days = WHEN_DAYS.get(when or "")
    return start + timedelta(days=days) if start and days else None


def overdue_tasks(tasks: list[dict], start: date | None, today: date) -> list[dict]:
    """Невыполненные шаги, срок этапа которых прошёл. Самые просроченные — первыми."""
    out = []
    for t in tasks or []:
        if t.get("status") not in ("pending", "returned"):
            continue
        due = due_date(start, t.get("when"))
        if due and today > due:
            out.append({"title": t.get("title", ""), "when": t.get("when"), "due": due,
                        "days": (today - due).days, "returned": t.get("status") == "returned"})
    return sorted(out, key=lambda x: -x["days"])


def request_label(r: dict) -> str:
    f = r.get("fields") or {}
    if r.get("type") == "absences":
        a, b = parse_day(f.get("date_from")), parse_day(f.get("date_to"))
        dates = ddmm(a) if a and (not b or a == b) else (f"{ddmm(a)}–{ddmm(b)}" if a and b else "")
        return f"{KIND.get(f.get('kind'), 'Отсутствие')} {dates}".strip()
    system = f.get("system") or "система"
    return f"Доступ {system[:1].upper() + system[1:]} ({LEVEL.get(f.get('level'), f.get('level') or '')})"


def recent(dt_value: str | None, now: datetime, hours: int) -> bool:
    dt = parse_dt(dt_value)
    return bool(dt and now - dt <= timedelta(hours=hours))


def plural(n: int, one: str, few: str, many: str) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many


def days_ago(n: int) -> str:
    return f"{n} {plural(n, 'день', 'дня', 'дней')}"


# ---------- шаблоны: что точно попадёт в сообщение ----------

def digest_template(f: dict) -> str:
    lines = [f"**Доброе утро, {f['first_name']}!** {f['day_no']}-й день стажировки, "
             f"выполнено {f['done']} из {f['total']} шагов."]
    if f.get("next_task"):
        nt = f["next_task"]
        lines.append(f"- **В фокусе сегодня:** «{nt['title']}» ({WHEN_LABEL.get(nt.get('when'), nt.get('when') or '')}).")
    for t in f["overdue"][:3]:
        lines.append(f"- **Просрочено:** «{t['title']}» — срок был {ddmm(t['due'])}, {days_ago(t['days'])} назад.")
    for t in f["returned"][:2]:
        lines.append(f"- **Вернули на доработку:** «{t}».")
    if f["waiting"]:
        lines.append(f"- **Ждут подтверждения наставника:** {len(f['waiting'])} "
                     f"{plural(len(f['waiting']), 'шаг', 'шага', 'шагов')}.")
    for r in f["requests"][:4]:
        lines.append(f"- **Заявка {r['id']}:** {r['label']} — {r['status']}.")
    for m in f["meetings"][:3]:
        lines.append(f"- **Встреча:** {m['when']} — {m['title']}.")
    for q in f["answers"][:2]:
        lines.append(f"- **Ответ от наставника ({f['mentor_first']})** на вопрос «{q}» — в «Мои заявки».")
    lines.append("Если непонятно, что делать на шаге, нажми «Спросить AI» рядом с ним в маршруте.")
    return "\n".join(lines)


def overdue_template(f: dict) -> str:
    lines = [f"**{f['first_name']}, есть просроченные шаги:**"]
    for t in f["overdue"][:5]:
        lines.append(f"- «{t['title']}» — срок был {ddmm(t['due'])}, {days_ago(t['days'])} назад.")
    lines.append("Если застрял, нажми «Спросить AI» у шага в маршруте или напиши наставнику. "
                 "Если шаг уже сделан, отметь его, чтобы наставник увидел.")
    return "\n".join(lines)


def agenda_template(trainees: list[dict]) -> str:
    blocks = ["**Повестка к 1:1** — собрано AI-buddy по данным за неделю."]
    for t in trainees:
        lines = [f"### {t['name']} · {t['track']} · {t['done']} из {t['total']} шагов"]
        if t["questions"]:
            qs = "; ".join(f"«{q['text']}»{'' if q['answered'] else ' (без ответа)'}" for q in t["questions"][:4])
            lines.append(f"- **Вопросы за неделю ({len(t['questions'])}):** {qs}.")
        if t["waiting"]:
            lines.append(f"- **Ждут твоего подтверждения:** " + "; ".join(f"«{x}»" for x in t["waiting"][:4]) + ".")
        if t["overdue"]:
            lines.append("- **Просрочено:** " + "; ".join(
                f"«{x['title']}» ({days_ago(x['days'])})" for x in t["overdue"][:3]) + ".")
        if t["requests"]:
            lines.append("- **Заявки:** " + "; ".join(f"{r['id']} {r['label']} — {r['status']}" for r in t["requests"][:3]) + ".")
        topics = []
        if any(not q["answered"] for q in t["questions"]):
            topics.append("ответить на открытые вопросы")
        if t["overdue"]:
            topics.append("разобрать, что мешает закрыть просроченные шаги")
        if t["waiting"]:
            topics.append("проверить и подтвердить выполненные шаги")
        if not topics:
            topics.append("обратная связь по первой задаче и планы на неделю")
        lines.append("- **Что обсудить:** " + "; ".join(topics) + ".")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


# ---------- сбор фактов из бэкенда ----------

async def intern_facts(user_id: str, today: date, now: datetime) -> dict:
    ctx = await api.get_context(user_id)
    tasks = await api.get_tasks(user_id) or []
    try:
        meetings = await api.get_calendar(user_id)
    except ApiError:
        meetings = []
    try:
        questions = await api.get_questions(user_id)
    except ApiError:
        questions = []
    user = ctx.get("user") or {}
    start = parse_day(user.get("start_date"))
    mentor = (ctx.get("mentor") or {}).get("name") or "Наставник"
    upcoming = []
    for m in meetings:
        dt = parse_dt(m.get("starts_at"))
        if dt and today <= dt.date() <= today + timedelta(days=1):
            day = "сегодня" if dt.date() == today else "завтра"
            upcoming.append({"when": f"{day} в {dt.strftime('%H:%M')}", "title": m.get("title", "встреча")})
    reqs = []
    for r in ctx.get("requests") or []:
        hist = r.get("history") or []
        last = hist[-1].get("at") if hist else None
        if r.get("status") in OPEN_REQUESTS or (r.get("status") in ("approved", "issued", "rejected") and recent(last, now, 24)):
            reqs.append({"id": r.get("id"), "label": request_label(r), "status": REQUEST_STATUS.get(r.get("status"), r.get("status"))})
    # В фокусе — первый невыполненный шаг; шаги «ждут подтверждения» уже на стороне наставника.
    open_steps = sorted((t for t in tasks if t.get("status") in ("pending", "returned")),
                        key=lambda t: (WHEN_ORDER.index(t["when"]) if t.get("when") in WHEN_ORDER else 99, t.get("order", 0)))
    nt = open_steps[0] if open_steps else None
    return {
        "first_name": (user.get("name") or "").split(" ")[0] or "привет",
        "day_no": (today - start).days + 1 if start else 1,
        "done": ctx.get("tasks_done", 0), "total": ctx.get("tasks_total", 0),
        "next_task": nt,
        "overdue": overdue_tasks(tasks, start, today),
        "returned": [t.get("title") for t in tasks if t.get("status") == "returned"],
        "waiting": [t.get("title") for t in tasks if t.get("status") == "done_by_intern"],
        "requests": reqs,
        "meetings": upcoming,
        "answers": [q.get("text") for q in questions if q.get("answer") and recent(q.get("answered_at") or q.get("created_at"), now, 24)],
        "mentor_first": mentor.split(" ")[0],
    }


async def trainee_facts(mentor_id: str, trainee: dict, questions: list[dict], today: date, now: datetime) -> dict:
    detail = await api.get_trainee(mentor_id, trainee["id"])
    tasks = detail.get("tasks") or []
    start = parse_day(trainee.get("start_date"))
    week = [q for q in questions if q.get("intern_id") == trainee["id"] and recent(q.get("created_at"), now, 24 * 7)]
    return {
        "name": trainee.get("name", trainee["id"]),
        "track": trainee.get("track", ""),
        "done": trainee.get("Done", 0), "total": trainee.get("Total", len(tasks)),
        "questions": [{"text": q.get("text", ""), "answered": bool(q.get("answer"))} for q in week],
        "waiting": [t.get("title") for t in tasks if t.get("status") == "done_by_intern"],
        "overdue": overdue_tasks(tasks, start, today),
        "requests": [{"id": r.get("id"), "label": request_label(r), "status": REQUEST_STATUS.get(r.get("status"), r.get("status"))}
                     for r in detail.get("requests") or [] if r.get("status") in OPEN_REQUESTS],
    }


# ---------- текст: модель переписывает факты, шаблон — запасной вариант ----------

STYLE = {
    "digest": ("Ты — AI-buddy, помощник стажёра Авито. Перепиши утренний дайджест для стажёра: "
               "на «ты», дружелюбно и коротко, Markdown, не больше 8 строк. Сохрани все факты, названия, "
               "даты и номера заявок как есть. Ничего не добавляй от себя: только то, что есть в тексте."),
    "overdue": ("Ты — AI-buddy. Перепиши напоминание о просроченных шагах: на «ты», бережно, без упрёков, "
                "Markdown, не больше 6 строк. Сохрани названия шагов и даты. Ничего не добавляй от себя."),
    "agenda": ("Ты — AI-buddy. Перепиши повестку к встречам 1:1 для наставника: Markdown, по разделу "
               "на стажёра (заголовок ### с именем), кратко. Сохрани все факты, вопросы и номера заявок. "
               "В «Что обсудить» оставь 1–3 пункта, которые следуют из фактов. Ничего не выдумывай."),
}


_proactive_llm: LLMClient | None = None


def proactive_llm():
    """Отдельная быстрая модель для текстов крона (PROACTIVE_LLM_MODEL), запасные — модели чата.
    В демо-режиме — та же заглушка, что у чата."""
    global _proactive_llm
    base = get_llm()
    if getattr(base, "is_fake", False):
        return base
    if _proactive_llm is None:
        model = settings.PROACTIVE_LLM_MODEL or settings.LLM_MODEL
        chain = [m for m in [settings.LLM_MODEL, *settings.LLM_FALLBACK_MODELS] if m != model]
        _proactive_llm = LLMClient(model=model, fallbacks=chain)
    return _proactive_llm


async def compose(kind: str, template: str) -> tuple[str, str]:
    """Возвращает (текст, источник): 'llm' или 'template'."""
    llm = proactive_llm()
    if getattr(llm, "is_fake", False):
        return template, "template"
    try:
        msg = await llm.chat([{"role": "system", "content": STYLE[kind]},
                              {"role": "user", "content": template}])
        text = (getattr(msg, "content", None) or "").strip()
    except Exception as exc:  # noqa: BLE001 — крон не должен падать из-за модели
        log.warning("proactive %s: LLM unavailable, template used: %s", kind, exc)
        return template, "template"
    if not text or len(text) > MAX_TEXT:
        return template, "template"
    return text, "llm"


async def deliver(user_id: str, kind: str, text: str, once_per_day: bool) -> bool:
    res = await api.add_notification(user_id, f"ai.{kind}", text, once_per_day=once_per_day)
    return bool((res or {}).get("created", True))


# ---------- задания ----------

def now_utc() -> datetime:
    return datetime.now(timezone.utc)


async def morning_digest(user_id: str, *, today: date | None = None, now: datetime | None = None,
                         send: bool = True, once_per_day: bool = False) -> dict:
    now = now or now_utc()
    today = today or now.date()
    facts = await intern_facts(user_id, today, now)
    text, source = await compose("digest", digest_template(facts))
    sent = await deliver(user_id, "digest", text, once_per_day) if send else False
    return {"kind": "digest", "user_id": user_id, "text": text, "source": source, "sent": sent}


async def overdue_reminder(user_id: str, *, today: date | None = None, now: datetime | None = None,
                           send: bool = True, once_per_day: bool = True) -> dict | None:
    now = now or now_utc()
    today = today or now.date()
    facts = await intern_facts(user_id, today, now)
    if not facts["overdue"]:
        return None
    text, source = await compose("overdue", overdue_template(facts))
    sent = await deliver(user_id, "overdue", text, once_per_day) if send else False
    return {"kind": "overdue", "user_id": user_id, "text": text, "source": source, "sent": sent}


async def mentor_agenda(mentor_id: str, *, today: date | None = None, now: datetime | None = None,
                        send: bool = True, once_per_day: bool = False) -> dict | None:
    now = now or now_utc()
    today = today or now.date()
    trainees = await api.get_trainees(mentor_id)
    if not trainees:
        return None
    questions = await api.get_mentor_questions(mentor_id)
    facts = [await trainee_facts(mentor_id, t, questions, today, now) for t in trainees]
    text, source = await compose("agenda", agenda_template(facts))
    sent = await deliver(mentor_id, "agenda", text, once_per_day) if send else False
    return {"kind": "agenda", "user_id": mentor_id, "text": text, "source": source, "sent": sent}


async def run_job(job: str, hr_user: str, *, today: date | None = None, now: datetime | None = None) -> dict:
    """Запуск задания для всех: стажёров перечисляет HR BP (видит всех), наставников берём из стажёров.
    Повторный запуск в тот же день ничего не дублирует: бэкенд пропускает второе уведомление."""
    if job not in JOBS:
        raise ValueError(f"Unknown job: {job}")
    interns = await api.get_all_trainees(hr_user)
    targets = sorted({i["mentor_id"] for i in interns if i.get("mentor_id")}) if job == "agenda" else [i["id"] for i in interns]
    fn = {"digest": morning_digest, "overdue": overdue_reminder, "agenda": mentor_agenda}[job]
    stats = {"job": job, "users": len(targets), "sent": 0, "skipped": 0, "errors": 0}
    for uid in targets:
        try:
            res = await fn(uid, today=today, now=now, once_per_day=True)
        except Exception as exc:  # noqa: BLE001 — один пользователь не должен ронять весь прогон
            log.warning("proactive %s for %s failed: %s", job, uid, exc)
            stats["errors"] += 1
            continue
        stats["sent" if res and res["sent"] else "skipped"] += 1
    log.info("proactive job done: %s", stats)
    return stats
