"""Петля знаний: ответ наставника → фрагмент базы знаний → находится следующим стажёром команды."""
import asyncio
import os
from dataclasses import replace
from unittest.mock import AsyncMock, Mock

import pytest

from app.agent import tools
from app.rag import mentor_answers, search
from app.rag.client import BackendClient
from app.rag.embedder import FakeEmbedder
from app.rag.mentor_answers import answer_chunk, sync_mentor_answers
from app.rag.models import UserProfile
from app.rag.search import access_filter, search_knowledge

ANSWER = {'id': 'Q-1', 'question': 'Как запустить интеграционные тесты локально?',
          'answer': 'make env-up, затем make test-integration', 'team': 'Payments',
          'track': 'backend-go', 'mentor_id': 'mentor-1', 'mentor_name': 'Мария Кузнецова',
          'answered_at': '2026-11-14T10:30:00Z'}


def test_answer_chunk_is_visible_to_whole_team_and_cites_mentor():
    c = answer_chunk(ANSWER)
    assert c.id == 'mentor_answer:Q-1' and c.source == 'mentor_answer'
    assert c.src_code == 'M' and c.team == 'Payments'
    # ответ полезен всей команде, а не только направлению того, кто спросил
    assert c.track == 'all' and c.role_tag == 'all'
    assert c.doc_title == 'Ответ наставника'
    assert c.section.startswith('Мария Кузнецова, 14.11.2026: Как запустить')
    assert 'Вопрос стажёра: Как запустить' in c.content and 'make test-integration' in c.content


def test_answer_chunk_trims_long_question_and_handles_missing_fields():
    c = answer_chunk({'id': 'Q-2', 'question': 'а' * 300, 'answer': 'да', 'answered_at': 'не дата'})
    assert len(c.section.split(': ', 1)[1]) == 118 and c.section.endswith('…')
    assert c.team == 'all' and 'наставник' in c.section


class FakeCursor:
    def __init__(self, db):
        self.db = db
    def __enter__(self): return self
    def __exit__(self, *a): pass
    def execute(self, sql, args=None):
        self.db.calls.append((sql, args))
    def fetchall(self):
        return self.db.known


class FakeConn:
    def __init__(self, known=()):
        self.known, self.calls = list(known), []
    def cursor(self): return FakeCursor(self)
    def transaction(self):
        class T:
            def __enter__(s): return s
            def __exit__(s, *a): pass
        return T()


@pytest.fixture(autouse=True)
def no_schema(monkeypatch):
    monkeypatch.setattr(mentor_answers, 'prepare_schema', lambda conn, dim: None)
    monkeypatch.setattr(mentor_answers, '_schema_ready', False)


def test_sync_embeds_only_new_or_changed_answers(settings):
    same = answer_chunk(ANSWER)
    changed = dict(ANSWER, id='Q-2', answer='новый текст')
    stale = answer_chunk(dict(changed, answer='старый текст'))
    conn = FakeConn(known=[(same.id, same.content, same.team), (stale.id, stale.content, stale.team)])
    em = Mock(wraps=FakeEmbedder(64))
    n = sync_mentor_answers(conn, em, settings, [ANSWER, changed, dict(ANSWER, id='Q-3'),
                                                  {'id': 'Q-4', 'answer': '  '}])
    assert n == 2  # Q-2 изменился, Q-3 новый; Q-1 без изменений, Q-4 без ответа
    em.embed.assert_called_once()
    inserted = [args[0] for sql, args in conn.calls if 'INSERT INTO kb_chunks' in sql]
    assert inserted == ['mentor_answer:Q-2', 'mentor_answer:Q-3']
    assert all('ON CONFLICT (id) DO UPDATE' in sql for sql, _ in conn.calls if 'INSERT' in sql)


def test_sync_nothing_to_do(settings):
    conn = FakeConn(known=[(answer_chunk(ANSWER).id, answer_chunk(ANSWER).content, 'Payments')])
    assert sync_mentor_answers(conn, FakeEmbedder(64), settings, [ANSWER]) == 0
    assert sync_mentor_answers(FakeConn(), FakeEmbedder(64), settings, []) == 0


def test_sync_rejects_wrong_embedding_batch(settings):
    class Broken:
        def embed(self, texts): return []
    with pytest.raises(ValueError, match='batch length'):
        sync_mentor_answers(FakeConn(), Broken(), settings, [ANSWER])


def test_team_filter_in_access_sql():
    where, params = access_filter(UserProfile('intern-2', 'intern', 'frontend', 'Payments'))
    assert 'c.team = ANY(%s::text[])' in where and params == [['all', 'frontend'], ['Payments', 'all']]
    where, params = access_filter(UserProfile('mentor-1', 'mentor', 'all', 'Payments'))
    assert params == [['Payments', 'all']]
    assert access_filter(UserProfile('lead-1', 'lead', 'all', 'Payments')) == ('TRUE', [])


class Backend:
    def __init__(self, answers=None, fail=False):
        self.answers, self.fail = answers or [], fail
    def get_me(self, uid):
        return UserProfile(uid, 'intern', 'frontend', 'Payments')
    def get_mentor_answers(self, uid):
        if self.fail:
            raise RuntimeError('backend down')
        return self.answers


def test_search_syncs_mentor_answers_before_searching(monkeypatch, settings):
    seen = []
    monkeypatch.setattr(search, 'sync_mentor_answers', lambda conn, em, s, answers: seen.append(answers))
    monkeypatch.setattr(search, 'search_from_profile', lambda q, p, conn, em, s: [])
    search_knowledge('тесты', 'intern-2', settings=settings, backend_client=Backend([ANSWER]),
                     embedder=FakeEmbedder(64), connection=object())
    assert seen == [[ANSWER]]


def test_search_survives_backend_and_sync_failures(monkeypatch, settings):
    monkeypatch.setattr(search, 'search_from_profile', lambda q, p, conn, em, s: [])
    # бэкенд не отдал ответы — поиск по основной базе всё равно идёт
    assert search_knowledge('x', 'intern-2', settings=settings, backend_client=Backend(fail=True),
                            embedder=FakeEmbedder(64), connection=object()) == []

    def broken(*a):
        raise RuntimeError('db error')
    conn = Mock()
    monkeypatch.setattr(search, 'sync_mentor_answers', broken)
    assert search_knowledge('x', 'intern-2', settings=settings, backend_client=Backend([ANSWER]),
                            embedder=FakeEmbedder(64), connection=conn) == []
    conn.rollback.assert_called_once()


def test_backend_client_mentor_answers(monkeypatch):
    seen = {}
    def get(url, headers, timeout):
        seen.update(url=url, headers=headers)
        r = Mock()
        r.json.return_value = None
        return r
    monkeypatch.setattr('requests.get', get)
    assert BackendClient('http://api:8080').get_mentor_answers('intern-2') == []
    assert seen == {'url': 'http://api:8080/api/v1/kb/mentor-answers', 'headers': {'X-User-ID': 'intern-2'}}


def test_agent_logs_metric_when_mentor_answer_found(monkeypatch):
    hit = {'content': 'Ответ наставника', 'doc_title': 'Ответ наставника', 'section': 'Мария Кузнецова, 14.11.2026: тесты',
           'track': 'all', 'src_code': 'M', 'score': 0.03, 'source': 'mentor_answer'}
    monkeypatch.setattr(tools, 'rag_search_sync', lambda q, u: [hit])
    log = AsyncMock()
    monkeypatch.setattr(tools.api, 'log_event', log)
    res = asyncio.run(tools.execute_tool('search_knowledge', {'query': 'тесты'}, 'intern-2'))
    assert res['found'] and res['results'][0]['label'] == 'M'
    log.assert_awaited_once_with('intern-2', 'kb.mentor_answer_found', hit['section'])

    # сбой записи метрики не ломает ответ
    monkeypatch.setattr(tools.api, 'log_event', AsyncMock(side_effect=RuntimeError('x')))
    assert asyncio.run(tools.execute_tool('search_knowledge', {'query': 'тесты'}, 'intern-2'))['found']


@pytest.mark.integration
def test_real_pgvector_mentor_answers_are_team_scoped(tmp_path, settings):
    """Настоящий pgvector: ответ наставника команды Payments находят только стажёры Payments."""
    dsn = os.environ.get('TEST_DATABASE_URL')
    if not dsn:
        pytest.skip('No separate TEST_DATABASE_URL supplied')
    from app.rag.db import connect
    from app.rag.indexer import index_knowledge
    from app.rag.search import search_from_profile
    (tmp_path / 'open.md').write_text('# Открытая база\n\nГде находится Jira? В проекте команды.', encoding='utf-8')
    s = replace(settings, source_dir=tmp_path, database_url=dsn, min_vector_similarity=0.0)
    em = FakeEmbedder(64)
    other = dict(ANSWER, id='Q-9', team='Other', answer='уникальноеслово у другой команды')
    with connect(dsn) as conn:
        index_knowledge(conn, em, s, rebuild=True)
        mentor_answers._schema_ready = False
        from app.rag.db import prepare_schema
        prepare_schema(conn, s.embedding_dim)
        assert sync_mentor_answers(conn, em, s, [ANSWER, other]) == 2
        assert sync_mentor_answers(conn, em, s, [ANSWER, other]) == 0  # повторно ничего не пересчитывает
        q = 'интеграционные тесты make test-integration'
        ours = search_from_profile(q, UserProfile('intern-2', 'intern', 'frontend', 'Payments'), conn, em, s)
        assert any(h.src_code == 'M' and h.doc_title == 'Ответ наставника' for h in ours)
        assert not any('уникальноеслово' in h.content for h in
                       search_from_profile('уникальноеслово', UserProfile('intern-2', 'intern', 'frontend', 'Payments'), conn, em, s))
        theirs = search_from_profile('уникальноеслово', UserProfile('x-1', 'intern', 'qa', 'Other'), conn, em, s)
        assert any('уникальноеслово' in h.content for h in theirs)
        lead = search_from_profile('уникальноеслово', UserProfile('lead-1', 'lead', 'all', 'Payments'), conn, em, s)
        assert any('уникальноеслово' in h.content for h in lead)
