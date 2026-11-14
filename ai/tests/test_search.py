from dataclasses import replace
from unittest.mock import Mock

import pytest

from app.rag.client import BackendClient
from app.rag.embedder import FakeEmbedder, OllamaEmbedder, _validate_vectors
from app.rag.models import UserProfile
from app.rag.search import access_filter, build_search_sql, search_knowledge, search_from_profile


@pytest.mark.parametrize('role,track,expected,extra', [
    ('intern','backend-go',"c.role_tag = 'all'",[['all','backend-go']]),
    ('intern','qa',"c.role_tag = 'all'",[['all','qa']]),
    ('mentor','all',"IN ('all', 'mentor')",[]),
    ('lead','all','TRUE',[]),
    ('hr_bp','all','TRUE',[]),
])
def test_sql_permissions(role, track, expected, extra):
    profile = UserProfile('test', role, track)
    where, params = access_filter(profile)
    sql, where_params = build_search_sql(profile)
    assert expected in where and expected in sql
    assert params == where_params
    if role in ('intern', 'mentor'):
        assert 'c.team = ANY(%s::text[])' in sql
    if role == 'intern':
        assert 'c.track = ANY(%s::text[])' in sql
        assert "role_tag" in sql
    assert 'LIMIT 10' in sql and 'LIMIT 5' in sql
    assert "websearch_to_tsquery('russian'" in sql
    assert '1.0/(60 + v.pos)' in sql


def test_bad_role_is_rejected():
    with pytest.raises(ValueError):
        access_filter(UserProfile('x','admin','all'))


def test_backend_profile_used_and_forged_role_ignored(settings):
    class FakeBackend:
        def get_me(self, uid):
            assert uid == 'intern-1'
            return UserProfile(uid, 'intern', 'backend-go')
    class Cursor:
        def __init__(self):
            self.args = []
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def execute(self, sql, args=None):
            self.args = args or []
            if 'WITH v_candidates' in sql:
                assert "c.role_tag = 'all'" in sql
                # фильтры доступа: направление и команда, в обеих ветках поиска
                assert self.args[1] == ['all','backend-go'] and self.args[2] == ['all']
                assert self.args[7] == ['all','backend-go'] and self.args[8] == ['all']
        def fetchone(self): return ('fake:64',)
        def fetchall(self): return [('Ваша задача', 'Первая неделя', 'Backend, Go','backend-go','A',0.031,'base.md')]
    class DB:
        def cursor(self): return Cursor()
    result = search_knowledge('Как начинать?', {'id':'intern-1', 'role':'lead','track':'qa'},
                              settings=settings, backend_client=FakeBackend(),
                              embedder=FakeEmbedder(64), connection=DB())
    assert result[0]['track'] == 'backend-go'
    assert result[0]['source'] == 'base.md'


def test_backend_me_auth_header(monkeypatch):
    seen = {}
    def get(url, headers, timeout):
        seen['url'] = url
        seen['headers'] = headers
        response = Mock()
        response.json.return_value = {'id':'intern-3','role':'intern','track':'qa'}
        return response
    monkeypatch.setattr('requests.get', get)
    profile = BackendClient('http://api:8080').get_me('intern-3')
    assert profile.track == 'qa'
    assert seen['url'] == 'http://api:8080/api/v1/me'
    assert seen['headers'] == {'X-User-ID':'intern-3'}


def test_backend_me_rejects_mismatched_identity(monkeypatch):
    def get(*args, **kwargs):
        response = Mock()
        response.json.return_value = {'id':'lead-1','role':'lead','track':'all'}
        return response
    monkeypatch.setattr('requests.get', get)
    with pytest.raises(ValueError, match='identity'):
        BackendClient('http://localhost:8080').get_me('intern-1')


def test_ollama_embed_interface(monkeypatch):
    def post(url, json, timeout):
        assert url == 'http://ollama:11434/api/embed'
        assert json['model'] == 'bge-m3'
        response = Mock()
        response.json.return_value = {'embeddings': [[0.1, 0.2], [0.3, 0.4]]}
        return response
    monkeypatch.setattr('requests.post', post)
    assert OllamaEmbedder('http://ollama:11434', dimension=2).embed(['a','b']) == [[0.1,0.2],[0.3,0.4]]


def test_fake_embedding_stability():
    em = FakeEmbedder(128)
    assert em.embed(['jira'])[0] == em.embed(['jira'])[0]
    assert em.embed(['jira'])[0] != em.embed(['grafana'])[0]
    with pytest.raises(ValueError):
        _validate_vectors([[0.3]], 1, 1024)


def test_not_found_empty_and_mismatched_model(settings):
    class Cursor:
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def execute(self, *a): pass
        def fetchone(self): return ('fake:64',)
        def fetchall(self): return []
    class Conn:
        def cursor(self): return Cursor()
    assert search_from_profile('нет такого', UserProfile('intern-1','intern','backend-go'),
                               Conn(), FakeEmbedder(64), settings) == []
    assert search_from_profile('  ', UserProfile('intern-1','intern','backend-go'),
                               Conn(), FakeEmbedder(64), settings) == []
    with pytest.raises(RuntimeError, match='Embedding model changed'):
        search_from_profile('вопрос', UserProfile('intern-1','intern','backend-go'),
                            Conn(), FakeEmbedder(64), replace(settings, embedding_provider='ollama'))
