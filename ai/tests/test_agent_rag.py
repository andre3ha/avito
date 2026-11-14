import asyncio

import pytest

from app.agent import tools


def run(coro):
    return asyncio.run(coro)


def test_rag_hits_become_sources(monkeypatch):
    def fake_search(query, user_id):
        assert user_id == "intern-1"
        return [{"content": "Отгул подаётся за 3 рабочих дня", "doc_title": "Документ 1. Отгулы",
                 "section": "Параметры", "track": "all", "src_code": "A", "score": 0.03, "source": "kb.md"}]

    monkeypatch.setattr(tools, "rag_search_sync", fake_search)
    res = run(tools.execute_tool("search_knowledge", {"query": "отгул"}, "intern-1"))
    assert res["found"] is True
    assert res["results"][0]["document"] == "Документ 1. Отгулы"
    assert res["results"][0]["label"] == "A"
    assert res["sources"] == [{"title": "Документ 1. Отгулы", "section": "Параметры"}]


def test_rag_empty(monkeypatch):
    monkeypatch.setattr(tools, "rag_search_sync", lambda q, u: [])
    res = run(tools.execute_tool("search_knowledge", {"query": "x"}, "intern-1"))
    assert res["found"] is False


def test_rag_failure_does_not_break_chat(monkeypatch):
    def broken(q, u):
        raise RuntimeError("RAG index empty")

    monkeypatch.setattr(tools, "rag_search_sync", broken)
    res = run(tools.execute_tool("search_knowledge", {"query": "x"}, "intern-1"))
    assert res["found"] is False
    assert res["error"] == "rag_unavailable"


def test_rag_not_installed(monkeypatch):
    monkeypatch.setattr(tools, "rag_search_sync", None)
    res = run(tools.execute_tool("search_knowledge", {"query": "x"}, "intern-1"))
    assert res["found"] is False
