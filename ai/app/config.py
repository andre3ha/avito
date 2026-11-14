import os

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass


def env_list(name, default):
    return [x.strip() for x in os.getenv(name, default).split(",") if x.strip()]


class Settings:
    def __init__(self):
        self.API_URL = os.getenv("API_URL", "http://localhost:8080/api/v1")
        self.LLM_BASE_URL = os.getenv("LLM_BASE_URL", "https://openrouter.ai/api/v1")
        self.LLM_API_KEY = os.getenv("LLM_API_KEY", "")
        self.LLM_MODEL = os.getenv("LLM_MODEL", "deepseek/deepseek-v4-flash")
        self.LLM_FALLBACK_MODELS = env_list(
            "LLM_FALLBACK_MODELS", "anthropic/claude-haiku-5.5,google/gemini-3-flash-preview"
        )
        self.LLM_TIMEOUT = float(os.getenv("LLM_TIMEOUT", "45"))
        self.LLM_TEMPERATURE = float(os.getenv("LLM_TEMPERATURE", "0.2"))
        self.AGENT_MAX_STEPS = int(os.getenv("AGENT_MAX_STEPS", "5"))
        self.CORS_ORIGINS = env_list("CORS_ORIGINS", "*")
        # ИИ-крон (проактивность). В Авито расписание задаёт внутренний ИИ-крон, вызывая
        # POST /proactive/run/{job} с токеном; встроенный планировщик — его замена в прототипе.
        self.CRON_ENABLED = os.getenv("CRON_ENABLED", "true").lower() in ("1", "true", "yes")
        self.CRON_TOKEN = os.getenv("CRON_TOKEN", "")
        self.CRON_TZ = os.getenv("CRON_TZ", "Europe/Moscow")
        self.CRON_DIGEST_AT = os.getenv("CRON_DIGEST_AT", "09:00")
        self.CRON_OVERDUE_AT = os.getenv("CRON_OVERDUE_AT", "10:00")
        self.CRON_AGENDA_AT = os.getenv("CRON_AGENDA_AT", "09:30")
        self.CRON_AGENDA_WEEKDAYS = [int(x) for x in env_list("CRON_AGENDA_WEEKDAYS", "1,2,3,4,5")]
        self.CRON_HR_USER = os.getenv("CRON_HR_USER", "hr-1")
        # Модель для текстов ИИ-крона: короткие сообщения без инструментов, важна скорость.
        # Пусто — та же модель, что у чата.
        self.PROACTIVE_LLM_MODEL = os.getenv("PROACTIVE_LLM_MODEL", "google/gemini-3-flash-preview")

    @property
    def demo_mode(self):
        return not self.LLM_API_KEY


settings = Settings()
