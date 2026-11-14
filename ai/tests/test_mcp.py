"""MCP-сервер по настоящему Streamable HTTP: список инструментов, вызовы от имени пользователя."""
import json
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import mcp_server
from app.api_client import ApiError
from app.mcp_server import build_mcp

HEADERS = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}


@pytest.fixture
def mcp_client():
    server = build_mcp()
    import contextlib

    @contextlib.asynccontextmanager
    async def lifespan(_):
        async with server.session_manager.run():
            yield
    app = FastAPI(lifespan=lifespan)
    app.mount("/mcp", server.streamable_http_app())
    with TestClient(app) as c:
        yield c


def rpc(client, method, params=None, user="intern-1", rid=1):
    headers = dict(HEADERS, **({"X-User-ID": user} if user else {}))
    r = client.post("/mcp/", headers=headers, json={"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}})
    assert r.status_code == 200, r.text
    return r.json()


def tool(client, name, args=None, user="intern-1"):
    res = rpc(client, "tools/call", {"name": name, "arguments": args or {}}, user=user)["result"]
    if res.get("isError") or not res.get("content"):
        return res, None
    return res, json.loads(res["content"][0]["text"])


def test_lists_all_tools_with_schemas(mcp_client):
    tools = {t["name"]: t for t in rpc(mcp_client, "tools/list")["result"]["tools"]}
    assert set(tools) == {"get_my_context", "get_next_step", "search_knowledge", "get_required_access",
                          "get_my_requests", "create_absence_draft", "create_access_draft", "confirm_draft",
                          "send_question_to_mentor", "get_morning_digest", "get_one_on_one_agenda"}
    absence = tools["create_absence_draft"]["inputSchema"]
    assert absence["properties"]["kind"]["enum"] == ["day_off", "vacation", "study"]
    assert set(absence["required"]) == {"kind", "date_from", "date_to"}
    assert "ЧЕРНОВИК" in tools["create_absence_draft"]["description"]


def test_tool_calls_run_as_header_user(mcp_client, monkeypatch):
    seen = []

    async def execute(name, args, user_id):
        seen.append((name, args, user_id))
        return {"ok": name}
    monkeypatch.setattr(mcp_server.tools, "execute_tool", execute)
    _, out = tool(mcp_client, "search_knowledge", {"query": "отгул"}, user="intern-2")
    assert out == {"ok": "search_knowledge"}
    tool(mcp_client, "create_absence_draft", {"kind": "day_off", "date_from": "2026-11-27", "date_to": "2026-11-27"})
    for name in ("get_my_context", "get_next_step", "get_required_access", "get_my_requests"):
        tool(mcp_client, name)
    tool(mcp_client, "create_access_draft", {"system": "jira", "level": "read", "reason": "задача"})
    assert seen[0] == ("search_knowledge", {"query": "отгул"}, "intern-2")
    assert seen[1] == ("create_absence_draft", {"kind": "day_off", "date_from": "2026-11-27",
                                                "date_to": "2026-11-27", "comment": ""}, "intern-1")
    assert [s[0] for s in seen[2:]] == ["get_my_context", "get_next_step", "get_required_access",
                                        "get_my_requests", "create_access_draft"]


def test_without_user_header_is_an_error(mcp_client):
    res, _ = tool(mcp_client, "get_next_step", user=None)
    assert res["isError"] is True and "X-User-ID" in res["content"][0]["text"]


def test_bad_arguments_are_rejected_before_backend(mcp_client, monkeypatch):
    monkeypatch.setattr(mcp_server.tools, "execute_tool", AsyncMock())
    res, _ = tool(mcp_client, "create_absence_draft", {"kind": "sick", "date_from": "2026-11-27", "date_to": "2026-11-27"})
    assert res["isError"] is True
    mcp_server.tools.execute_tool.assert_not_awaited()


def test_confirm_question_and_proactive_tools(mcp_client, monkeypatch):
    api = mcp_server.api
    monkeypatch.setattr(api, "submit_request", AsyncMock(return_value={"id": "ABS-1", "status": "submitted"}))
    monkeypatch.setattr(api, "ask_mentor", AsyncMock(return_value={"id": "Q-1"}))
    monkeypatch.setattr(mcp_server.jobs, "morning_digest", AsyncMock(return_value={"kind": "digest", "text": "Привет"}))
    monkeypatch.setattr(mcp_server.jobs, "mentor_agenda", AsyncMock(return_value=None))

    _, out = tool(mcp_client, "confirm_draft", {"draft_type": "absence", "request_id": "ABS-1"})
    assert out["status"] == "submitted"
    api.submit_request.assert_awaited_once_with("intern-1", "absence", "ABS-1")
    _, out = tool(mcp_client, "send_question_to_mentor", {"question": "Как оценят?", "context": "экватор"})
    assert out == {"status": "sent", "question": {"id": "Q-1"}}
    _, out = tool(mcp_client, "get_morning_digest")
    assert out["text"] == "Привет"
    assert mcp_server.jobs.morning_digest.await_args.kwargs == {"send": False}  # MCP только читает
    _, out = tool(mcp_client, "get_one_on_one_agenda", user="mentor-1")
    assert out["error"] == "no_trainees"

    # ошибки бэкенда возвращаются данными, а не падением сервера
    err = ApiError(403, "forbidden", "Недоступно")
    for name, target in (("confirm_draft", "submit_request"), ("send_question_to_mentor", "ask_mentor")):
        monkeypatch.setattr(api, target, AsyncMock(side_effect=err))
    _, out = tool(mcp_client, "confirm_draft", {"draft_type": "access", "request_id": "ACC-1"})
    assert out["status"] == 403
    _, out = tool(mcp_client, "send_question_to_mentor", {"question": "x", "context": "y"})
    assert out["error"] == "forbidden"
    monkeypatch.setattr(mcp_server.jobs, "morning_digest", AsyncMock(side_effect=err))
    monkeypatch.setattr(mcp_server.jobs, "mentor_agenda", AsyncMock(side_effect=err))
    assert tool(mcp_client, "get_morning_digest")[1]["status"] == 403
    assert tool(mcp_client, "get_one_on_one_agenda", user="mentor-1")[1]["status"] == 403


def test_main_app_mounts_mcp_and_runs_cron_in_lifespan(monkeypatch):
    """Приложение целиком: lifespan поднимает MCP-сессии и планировщик, /health сообщает о них."""
    from app import main
    from app.config import settings
    started = []

    async def fake_loop():
        started.append(True)
        import asyncio
        await asyncio.sleep(3600)
    monkeypatch.setattr(main, "scheduler_loop", fake_loop)
    monkeypatch.setattr(settings, "CRON_ENABLED", True)
    monkeypatch.setattr(main.api, "close", AsyncMock())
    monkeypatch.setattr(main, "mcp", build_mcp())
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "path", "") != "/mcp"]
    main.app.mount("/mcp", main.mcp.streamable_http_app())
    with TestClient(main.app) as c:
        health = c.get("/health").json()
        assert health["mcp"] == "/mcp/" and health["cron"] is True
        assert rpc(c, "tools/list")["result"]["tools"]
    assert started == [True]
    main.api.close.assert_awaited_once()
