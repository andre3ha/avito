import asyncio
import contextlib
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api_client import api
from app.chat.router import router as chat_router
from app.config import settings
from app.mcp_server import build_mcp
from app.proactive.router import router as proactive_router
from app.proactive.scheduler import scheduler_loop

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

mcp = build_mcp()


@contextlib.asynccontextmanager
async def lifespan(_app: FastAPI):
    # MCP-сессии и встроенный ИИ-крон живут столько же, сколько приложение.
    async with mcp.session_manager.run():
        cron = asyncio.create_task(scheduler_loop()) if settings.CRON_ENABLED else None
        try:
            yield
        finally:
            if cron:
                cron.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await cron
    await api.close()


app = FastAPI(title="AI-buddy AI service", version="0.2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-User-ID"],
)

app.include_router(chat_router)
app.include_router(proactive_router)
# Инструменты AI-buddy по протоколу MCP (Streamable HTTP): http://<ai>/mcp/
app.mount("/mcp", mcp.streamable_http_app())


@app.get("/health")
async def health():
    return {"status": "ok", "llm": "demo" if settings.demo_mode else settings.LLM_MODEL,
            "mcp": "/mcp/", "cron": settings.CRON_ENABLED}
