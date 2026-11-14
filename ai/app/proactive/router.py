"""HTTP-ручки проактивности.

- POST /proactive/digest — стажёр получает свежий дайджест (кнопка «Обновить» в интерфейсе);
- POST /proactive/agenda — наставник собирает повестку к 1:1 по своим стажёрам;
- POST /proactive/run/{job} — точка входа для ИИ-крона Авито: задание для всех, с токеном X-Cron-Token.
"""
from __future__ import annotations

import hmac

from fastapi import APIRouter, Header, HTTPException

from app.api_client import ApiError, api
from app.config import settings
from app.proactive import jobs

router = APIRouter(prefix="/proactive", tags=["proactive"])


async def require_role(user_id: str | None, role: str) -> dict:
    if not user_id:
        raise HTTPException(401, "Нужен заголовок X-User-ID")
    try:
        me = await api.get_me(user_id)
    except ApiError as exc:
        raise HTTPException(exc.status if exc.status in (401, 403, 404) else 502, exc.message) from exc
    if me.get("role") != role:
        raise HTTPException(403, "Недоступно для этой роли")
    return me


def backend_error(exc: ApiError) -> HTTPException:
    return HTTPException(502 if exc.status >= 500 else exc.status, exc.message)


@router.post("/digest")
async def digest(x_user_id: str | None = Header(default=None)):
    await require_role(x_user_id, "intern")
    try:
        return await jobs.morning_digest(x_user_id)
    except ApiError as exc:
        raise backend_error(exc) from exc


@router.post("/agenda")
async def agenda(x_user_id: str | None = Header(default=None)):
    await require_role(x_user_id, "mentor")
    try:
        res = await jobs.mentor_agenda(x_user_id)
    except ApiError as exc:
        raise backend_error(exc) from exc
    if res is None:
        raise HTTPException(404, "У наставника нет стажёров")
    return res


@router.post("/run/{job}")
async def run(job: str, x_cron_token: str | None = Header(default=None)):
    if not settings.CRON_TOKEN:
        raise HTTPException(403, "Запуск по токену выключен: задайте CRON_TOKEN")
    if not x_cron_token or not hmac.compare_digest(x_cron_token, settings.CRON_TOKEN):
        raise HTTPException(403, "Неверный X-Cron-Token")
    if job not in jobs.JOBS:
        raise HTTPException(404, f"Нет задания {job}; есть: {', '.join(jobs.JOBS)}")
    try:
        return await jobs.run_job(job, settings.CRON_HR_USER)
    except ApiError as exc:
        raise backend_error(exc) from exc
