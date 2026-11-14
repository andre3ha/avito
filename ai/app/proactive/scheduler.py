"""Встроенный планировщик — замена внутреннего ИИ-крона Авито в прототипе.

В Авито расписание держит ИИ-крон и вызывает POST /proactive/run/{job}. Здесь то же
самое делает фоновая задача: раз в минуту проверяет, не пора ли запустить задание.
Повторный запуск в тот же день (например, после рестарта) ничего не дублирует.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, time
from zoneinfo import ZoneInfo

from app.config import settings
from app.proactive.jobs import run_job

log = logging.getLogger(__name__)


def parse_hhmm(value: str) -> time:
    hh, mm = value.strip().split(":")
    return time(int(hh), int(mm))


def schedule() -> dict[str, tuple[time, list[int]]]:
    """Задание → (время запуска, дни недели ISO: 1 — понедельник)."""
    every_day = [1, 2, 3, 4, 5, 6, 7]
    return {
        "digest": (parse_hhmm(settings.CRON_DIGEST_AT), [1, 2, 3, 4, 5]),
        "overdue": (parse_hhmm(settings.CRON_OVERDUE_AT), every_day),
        "agenda": (parse_hhmm(settings.CRON_AGENDA_AT), settings.CRON_AGENDA_WEEKDAYS),
    }


def due_jobs(now: datetime, last_run: dict[str, str], plan: dict[str, tuple[time, list[int]]]) -> list[str]:
    """Задания, которым пора: наступило время, подходящий день недели, сегодня ещё не запускались."""
    today = now.date().isoformat()
    return [job for job, (at, days) in plan.items()
            if now.isoweekday() in days and now.time() >= at and last_run.get(job) != today]


async def scheduler_loop(tick_seconds: int = 60) -> None:
    tz = ZoneInfo(settings.CRON_TZ)
    plan = schedule()
    last_run: dict[str, str] = {}
    log.info("proactive scheduler started: %s (%s)",
             {k: v[0].strftime('%H:%M') for k, v in plan.items()}, settings.CRON_TZ)
    while True:
        now = datetime.now(tz)
        for job in due_jobs(now, last_run, plan):
            last_run[job] = now.date().isoformat()
            try:
                await run_job(job, settings.CRON_HR_USER, today=now.date())
            except Exception as exc:  # noqa: BLE001 — планировщик живёт дальше
                log.warning("proactive job %s failed: %s", job, exc)
        await asyncio.sleep(tick_seconds)
