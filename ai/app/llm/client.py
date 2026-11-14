import logging

from openai import APIError, APITimeoutError, AsyncOpenAI, RateLimitError

from app.config import settings
from app.llm.fake import FakeLLM

log = logging.getLogger(__name__)


class LLMUnavailable(Exception):
    pass


class LLMClient:
    is_fake = False

    def __init__(self, api_key=None, base_url=None, model=None, fallbacks=None, timeout=None, client=None):
        if fallbacks is None:
            fallbacks = settings.LLM_FALLBACK_MODELS
        self.models = [model or settings.LLM_MODEL, *fallbacks]
        self.client = client or AsyncOpenAI(
            api_key=api_key or settings.LLM_API_KEY,
            base_url=base_url or settings.LLM_BASE_URL,
            timeout=timeout or settings.LLM_TIMEOUT,
            max_retries=1,  # один повтор на модель
            default_headers={"X-Title": "AI-buddy Avito"},
        )

    async def chat(self, messages, tools=None):
        # Пробуем основную модель, потом запасные по очереди
        last_error = None
        for model in self.models:
            params = {"model": model, "messages": messages, "temperature": settings.LLM_TEMPERATURE}
            if tools:
                params["tools"] = tools
                params["tool_choice"] = "auto"
            try:
                resp = await self.client.chat.completions.create(**params)
                if not resp.choices:
                    raise LLMUnavailable(f"{model}: пустой ответ")
                log.info("LLM answered with %s", model)
                return resp.choices[0].message
            except (APITimeoutError, RateLimitError, APIError, LLMUnavailable) as exc:
                log.warning("LLM %s failed: %s", model, exc)
                last_error = exc
        raise LLMUnavailable(f"Все модели недоступны: {last_error}")


llm = None


def get_llm():
    # Без ключа — демо-режим на заглушке
    global llm
    if llm is None:
        llm = FakeLLM() if settings.demo_mode else LLMClient()
        log.info("LLM mode: %s", "demo" if settings.demo_mode else settings.LLM_MODEL)
    return llm
