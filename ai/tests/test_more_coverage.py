from dataclasses import replace
from pathlib import Path
from types import ModuleType
from unittest.mock import Mock
import json
import sys

import pytest

from app.rag.client import BackendClient
from app.rag.config import Settings
from app.rag.db import prepare_schema
from app.rag.embedder import OpenRouterEmbedder, build_embedder, FakeEmbedder
from app.rag.eval import main as eval_main
from app.rag.indexer import main as index_main
from app.rag.search import main as search_main


def test_build_embedder_providers(settings):
    assert isinstance(build_embedder(settings), FakeEmbedder)
    assert build_embedder(replace(settings, embedding_provider='ollama')).model == 'bge-m3'
    with pytest.raises(ValueError, match='Unknown'):
        build_embedder(replace(settings, embedding_provider='unknown'))
    with pytest.raises(ValueError, match='API_KEY'):
        build_embedder(replace(settings, embedding_provider='openrouter'))


def test_openrouter_embedder(monkeypatch):
    captured = {}
    def post(url, headers, json, timeout):
        captured.update(url=url, headers=headers, body=json)
        result = Mock()
        result.json.return_value = {'data':[{'index':1,'embedding':[0.0,1.0]},
                                             {'index':0,'embedding':[1.0,0.0]}]}
        return result
    monkeypatch.setattr('requests.post', post)
    embedder = OpenRouterEmbedder('secret', 'chosen-embedding-model', dimension=2)
    assert embedder.embed([]) == []
    assert embedder.embed(['a','b']) == [[1,0],[0,1]]
    assert 'Bearer secret' in captured['headers']['Authorization']
    assert captured['body']['model'] == 'chosen-embedding-model'


def test_ollama_empty():
    from app.rag.embedder import OllamaEmbedder
    assert OllamaEmbedder('http://localhost:11434').embed([]) == []


def test_db_schema_emits_hnsw_and_russian_tsv(monkeypatch):
    statements = []
    class C:
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def execute(self, sql): statements.append(sql)
        def fetchone(self): return None  # ограничения src_code ещё нет — схема его создаёт
    class Conn:
        def cursor(self): return C()
        def commit(self): pass
    # Pgvector library will be installed in deployment; mock its registration in unit tests.
    pgvec = ModuleType('pgvector')
    pgvecpsy = ModuleType('pgvector.psycopg')
    pgvecpsy.register_vector = lambda conn: None
    monkeypatch.setitem(sys.modules, 'pgvector', pgvec)
    monkeypatch.setitem(sys.modules, 'pgvector.psycopg', pgvecpsy)
    prepare_schema(Conn(), 64)
    sql = '\n'.join(statements)
    # петля знаний: команда фрагмента и метка M для ответов наставника
    assert "ADD COLUMN IF NOT EXISTS team" in sql and "'A', 'M'" in sql
    assert 'vector(64)' in sql
    assert "to_tsvector('russian', content)" in sql
    assert 'USING hnsw' in sql
    assert 'USING gin' in sql
    with pytest.raises(ValueError):
        prepare_schema(Conn(), 4097)


def test_db_dependency_error_without_psycopg():
    # В тестовом окружении psycopg может отсутствовать; ошибка установки понятная.
    import importlib.util
    if importlib.util.find_spec('psycopg') is None:
        from app.rag.db import connect
        with pytest.raises(RuntimeError, match='Install dependencies'):
            connect('postgresql://invalid')


def test_index_dry_run_cli(monkeypatch, capsys, settings):
    monkeypatch.setattr('sys.argv', ['indexer', '--dry-run'])
    monkeypatch.setenv('RAG_SOURCE_DIR', str(settings.source_dir))
    index_main()
    out = capsys.readouterr().out
    assert 'Всего фрагментов:' in out and 'backend-go' in out


def test_eval_cli(monkeypatch, capsys, tmp_path):
    cases = [{'query':'как оформить отгул','user_id':'intern-1','expected_doc_title':'Отгулы'}]
    input_path, output_path = tmp_path/'input.json', tmp_path/'result.json'
    input_path.write_text(json.dumps(cases, ensure_ascii=False), encoding='utf-8')
    import app.rag.eval as module
    monkeypatch.setattr(module, 'search_knowledge', lambda query, user_id:[
        {'doc_title':'Отгулы','track':'all'}])
    monkeypatch.setattr(sys, 'argv', ['eval', '--questions', str(input_path), '--out', str(output_path)])
    eval_main()
    report = json.loads(output_path.read_text(encoding='utf-8'))
    assert report['passed'] == 1
    assert 'Recall@5' in capsys.readouterr().out


def test_search_cli(monkeypatch, capsys):
    import app.rag.search as module
    monkeypatch.setattr(module, 'search_knowledge', lambda q,u: [{'doc_title':'Отгулы','content':'Ответ'}])
    monkeypatch.setattr(sys, 'argv', ['search','--user-id','intern-1','--query','отгул'])
    search_main()
    assert 'Отгулы' in capsys.readouterr().out


def test_backend_client_rejects_invalid_user():
    with pytest.raises(ValueError, match='user_id'):
        BackendClient('http://localhost:8080').get_me(' ')


def test_private_and_open_source_code(tmp_path):
    from app.rag.chunker import load_chunks
    (tmp_path/'normal.md').write_text('# Регламент\n\nПроцедура помечена (K).', encoding='utf-8')
    (tmp_path/'lead__private.md').write_text('# Закрыто\n\nМодельный документ (A).', encoding='utf-8')
    chunks = load_chunks(tmp_path)
    assert {c.role_tag for c in chunks} == {'lead','all'}
    assert {c.src_code for c in chunks} == {'K','A'}
