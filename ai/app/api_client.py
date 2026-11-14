import httpx

from app.config import settings

TIMEOUT = 10.0


class ApiError(Exception):
    def __init__(self, status, code, message):
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code
        self.message = message

    def to_dict(self):
        return {"error": self.code, "status": self.status, "message": self.message}


class ApiClient:
    def __init__(self, base_url=None, client=None):
        self.base_url = (base_url or settings.API_URL).rstrip("/")
        self.client = client or httpx.AsyncClient(timeout=TIMEOUT)

    async def close(self):
        await self.client.aclose()

    async def request(self, method, path, user_id, body=None):
        try:
            resp = await self.client.request(
                method, self.base_url + path, json=body, headers={"X-User-ID": user_id}
            )
        except httpx.HTTPError as exc:
            raise ApiError(503, "backend_unavailable", "Бэкенд недоступен") from exc

        if resp.status_code >= 400:
            try:
                data = resp.json()
            except ValueError:
                data = {}
            raise ApiError(resp.status_code, data.get("error", "error"), data.get("message", resp.text))

        return resp.json() if resp.content else None

    async def get_me(self, user_id):
        return await self.request("GET", "/me", user_id)

    async def get_context(self, user_id):
        return await self.request("GET", f"/users/{user_id}/context", user_id)

    async def get_tasks(self, user_id):
        return await self.request("GET", "/tasks", user_id)

    async def get_next_step(self, user_id):
        return await self.request("GET", "/tasks/next", user_id)

    async def get_required_access(self, user_id):
        return await self.request("GET", "/tracks/me/access", user_id)

    async def create_absence_draft(self, user_id, kind, date_from, date_to, comment=""):
        body = {"kind": kind, "date_from": date_from, "date_to": date_to, "comment": comment}
        return await self.request("POST", "/absences/draft", user_id, body)

    async def create_access_draft(self, user_id, system, level, reason=""):
        body = {"system": system, "level": level, "reason": reason}
        return await self.request("POST", "/access-requests/draft", user_id, body)

    async def submit_request(self, user_id, request_type, request_id):
        path = "/absences" if request_type == "absence" else "/access-requests"
        return await self.request("POST", f"{path}/{request_id}/submit", user_id, {})

    async def get_requests(self, user_id):
        absences = await self.request("GET", "/absences", user_id) or []
        accesses = await self.request("GET", "/access-requests", user_id) or []
        return absences + accesses

    async def ask_mentor(self, user_id, text, context=""):
        return await self.request("POST", "/questions", user_id, {"text": text, "context": context})

    async def get_questions(self, user_id):
        return await self.request("GET", "/questions", user_id) or []

    async def get_calendar(self, user_id):
        return await self.request("GET", "/calendar", user_id) or []

    async def get_trainees(self, mentor_id):
        return await self.request("GET", "/mentor/trainees", mentor_id) or []

    async def get_trainee(self, mentor_id, intern_id):
        return await self.request("GET", f"/mentor/trainees/{intern_id}", mentor_id) or {}

    async def get_mentor_questions(self, mentor_id):
        return await self.request("GET", "/mentor/questions", mentor_id) or []

    async def get_all_trainees(self, hr_id):
        return await self.request("GET", "/hr/trainees", hr_id) or []

    async def add_notification(self, user_id, kind, text, once_per_day=False):
        """Уведомление от ИИ-крона самому пользователю: ai.digest, ai.overdue, ai.agenda."""
        body = {"type": kind, "text": text, "once_per_day": once_per_day}
        return await self.request("POST", "/me/notifications", user_id, body)

    async def log_event(self, user_id, event_type, text=""):
        try:
            await self.request("POST", "/events", user_id, {"type": event_type, "text": text})
        except ApiError:
            pass


api = ApiClient()
