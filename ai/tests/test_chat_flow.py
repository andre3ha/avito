import asyncio
import re
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from app import api_client
from app.agent import prompt, tools
from app.chat import router as chat_router
from app.chat.store import ChatStore
from app.llm import client as llm_client
from app.llm.fake import FakeLLM

USERS = {"intern-1": "intern", "intern-2": "intern", "mentor-1": "mentor"}


def backend(request):
    path = request.url.path.replace("/api/v1", "")
    user = request.headers.get("X-User-ID")
    if path == "/me":
        if user not in USERS:
            return httpx.Response(401, json={"error": "unauthorized", "message": "нужен X-User-ID"})
        return httpx.Response(200, json={"id": user, "role": USERS[user], "track": "backend-go"})
    if path.startswith("/users/"):
        return httpx.Response(200, json={"user": {"name": "Александр"}, "track": {"name": "Backend (Go)"},
                                         "mentor": {"name": "Мария"}, "tasks_total": 10, "tasks_done": 1,
                                         "next_task": {"title": "Познакомься с командой"},
                                         "requests": [{"id": "ABS-1", "status": "submitted"}]})
    if path == "/absences/draft":
        return httpx.Response(200, json={"id": "ABS-9", "status": "draft"})
    if path == "/access-requests/draft":
        return httpx.Response(200, json={"id": "ACC-9", "status": "draft"})
    if path.endswith("/submit"):
        return httpx.Response(200, json={"id": path.split("/")[2], "status": "submitted"})
    if path == "/tracks/me/access":
        return httpx.Response(200, json={"accesses": [{"system": "jira", "level": "read", "approver": "lead", "requested": False}]})
    if path == "/tasks/next":
        return httpx.Response(200, json={"title": "Познакомься с командой"})
    if path in ("/absences", "/access-requests"):
        return httpx.Response(200, json=[{"id": "ABS-1", "status": "issued"}])
    if path == "/questions":
        return httpx.Response(200, json={"id": "Q-1"})
    if path == "/events":
        return httpx.Response(200, json={"status": "ok"})
    return httpx.Response(404, json={"error": "not_found", "message": "не найдено"})


@pytest.fixture
def client(monkeypatch):
    api_client.api.client = httpx.AsyncClient(transport=httpx.MockTransport(backend))
    monkeypatch.setattr(chat_router, "store", ChatStore())
    monkeypatch.setattr(chat_router, "get_llm", lambda: FakeLLM())
    monkeypatch.setattr(tools, "rag_search_sync", lambda q, u: [
        {"content": "Отгул подаётся за 3 рабочих дня", "doc_title": "Отгулы", "section": "Параметры",
         "track": "all", "src_code": "A", "score": 0.03, "source": "kb.md"}])
    from app.main import app
    return TestClient(app)


H = {"X-User-ID": "intern-1"}


def chat(c, text, headers=H, conv=None):
    body = {"message": text}
    if conv:
        body["conversation_id"] = conv
    return c.post("/chat", json=body, headers=headers)


def test_health(client):
    assert client.get("/health").json()["status"] == "ok"


def test_absence_draft_confirm_and_history(client):
    r = chat(client, "Хочу отгул в пятницу")
    assert "action_draft" in r.text and "sources" in r.text and "Отгулы" in r.text
    conv = re.search(r'"conversation_id": "(\w+)"', r.text).group(1)
    assert client.post("/chat/actions/ABS-9/confirm", headers=H).json()["status"] == "submitted"
    assert client.post("/chat/actions/ABS-9/confirm", headers=H).status_code == 409
    hist = client.get("/chat/history", params={"conversation_id": conv}, headers=H).json()
    assert len(hist["messages"]) == 2
    assert client.get("/chat/history", params={"conversation_id": conv}, headers={"X-User-ID": "intern-2"}).status_code == 403


def test_other_scenarios(client):
    assert "jira" in chat(client, "Какие доступы нужны?").text
    assert "Познакомься" in chat(client, "Что делать дальше?").text
    assert "ABS-1" in chat(client, "статус заявок").text
    assert "Привет" in chat(client, "привет").text
    assert "Отгул подаётся" in chat(client, "где правила").text
    r = chat(client, "Как меня будут оценивать? передай наставнику")
    q_id = re.search(r'"action_id": "(q-\w+)"', r.text).group(1)
    assert client.post(f"/chat/actions/{q_id}/confirm", headers=H).json()["status"] == "sent"


def test_cancel_and_errors(client):
    chat(client, "отгул завтра")
    assert client.post("/chat/actions/ABS-9/cancel", headers=H).json()["status"] == "cancelled"
    assert client.post("/chat/actions/nope/confirm", headers=H).status_code == 404
    assert client.post("/chat", json={"message": "x"}).status_code == 401
    assert chat(client, "x", headers={"X-User-ID": "mentor-1"}).status_code == 403
    assert chat(client, "x", headers={"X-User-ID": "ghost"}).status_code == 401
    assert client.get("/chat/history", params={"conversation_id": "nope"}, headers=H).status_code == 404


def test_llm_failure_and_step_limit(monkeypatch):
    from app.agent.loop import run_agent

    class Broken:
        async def chat(self, messages, tools=None):
            raise RuntimeError("down")

    class Looping:
        async def chat(self, messages, tools=None):
            call = SimpleNamespace(id="c1", function=SimpleNamespace(name="nope", arguments="{bad"))
            return SimpleNamespace(content="", tool_calls=[call])

    async def collect(llm):
        return [e async for e in run_agent(llm, "intern-1", "x", max_steps=2)]

    assert asyncio.run(collect(Broken()))[0]["event"] == "error"
    events = asyncio.run(collect(Looping()))
    assert events[-1]["data"]["limit_reached"] is True


def test_prompt_with_and_without_context():
    assert "Контекст стажёра не загружен" in prompt.build_system_prompt(None)
    text = prompt.build_system_prompt({"user": {"name": "А"}, "mentor": {"name": "Мария"},
                                       "requests": [{"id": "ABS-1", "status": "submitted"}]})
    assert "Мария" in text and "ABS-1" in text


def test_llm_client_fallback():
    from openai import APITimeoutError

    class Completions:
        async def create(self, **kw):
            if kw["model"] == "a":
                raise APITimeoutError(request=httpx.Request("POST", "http://x"))
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="ok", tool_calls=None))])

    fake = SimpleNamespace(chat=SimpleNamespace(completions=Completions()))
    c = llm_client.LLMClient(api_key="k", model="a", fallbacks=["b"], client=fake)
    assert asyncio.run(c.chat([], tools=[{"x": 1}])).content == "ok"
    c2 = llm_client.LLMClient(api_key="k", model="a", fallbacks=[], client=fake)
    with pytest.raises(llm_client.LLMUnavailable):
        asyncio.run(c2.chat([]))
    llm_client.llm = None
    assert llm_client.get_llm() is not None


def test_backend_unavailable():
    def down(request):
        raise httpx.ConnectError("no")
    api = api_client.ApiClient(base_url="http://x", client=httpx.AsyncClient(transport=httpx.MockTransport(down)))
    with pytest.raises(api_client.ApiError) as e:
        asyncio.run(api.get_me("intern-1"))
    assert e.value.status == 503
