from contextlib import nullcontext
from dataclasses import replace

import pytest

from app.rag.chunker import load_chunks
from app.rag.embedder import FakeEmbedder
from app.rag.indexer import index_knowledge, model_tag, vector_literal


class MemoryCursor:
    def __init__(self, db):
        self.db = db
        self.sql = ''
        self.args = None
    def __enter__(self): return self
    def __exit__(self, *args): pass
    def execute(self, sql, args=None):
        self.sql = sql
        self.args = args
        if sql.strip().startswith('DELETE FROM kb_chunks WHERE source'):
            self.db.rows = {k:v for k,v in self.db.rows.items() if v[1] not in args[0]}
        elif sql.strip() == 'DELETE FROM kb_chunks':
            self.db.rows.clear()
        elif 'INSERT INTO kb_chunks' in sql:
            self.db.rows[args[0]] = args
        elif 'INSERT INTO kb_meta' in sql:
            self.db.model = args[0]
    def fetchone(self):
        if 'SELECT value FROM kb_meta' in self.sql:
            return (self.db.model,) if self.db.model else None
        if 'SELECT EXISTS' in self.sql:
            return (bool(self.db.rows),)
        raise AssertionError(self.sql)


class MemoryConn:
    def __init__(self):
        self.rows = {}
        self.model = None
    def cursor(self): return MemoryCursor(self)
    def transaction(self): return nullcontext()


def test_reindex_twice_has_no_duplicates(monkeypatch, settings, tmp_path):
    monkeypatch.setattr('app.rag.indexer.prepare_schema', lambda conn, dim: None)
    (tmp_path / 'a.md').write_text('# Вопросы\n\nНастройка jira.\n', encoding='utf-8')
    s = replace(settings, source_dir=tmp_path)
    db = MemoryConn()
    first = index_knowledge(db, FakeEmbedder(64), s)
    second = index_knowledge(db, FakeEmbedder(64), s)
    assert first == second == len(db.rows) == 1
    assert db.model == 'fake:64'
    assert index_knowledge(db, FakeEmbedder(64), s, if_empty=True) == 0


def test_changed_embeddings_require_rebuild(monkeypatch, settings, tmp_path):
    monkeypatch.setattr('app.rag.indexer.prepare_schema', lambda conn, dim: None)
    (tmp_path / 'a.md').write_text('# FAQ\n\nКуда писать?\n', encoding='utf-8')
    s = replace(settings, source_dir=tmp_path)
    db = MemoryConn()
    index_knowledge(db, FakeEmbedder(64), s)
    changed = replace(s, embedding_provider='ollama')
    with pytest.raises(RuntimeError, match='Run --rebuild'):
        index_knowledge(db, FakeEmbedder(64), changed)
    assert index_knowledge(db, FakeEmbedder(64), changed, rebuild=True) == 1


def test_empty_data_and_vector_validation(monkeypatch, settings, tmp_path):
    monkeypatch.setattr('app.rag.indexer.prepare_schema', lambda conn, dim: None)
    with pytest.raises(ValueError, match='No knowledge files'):
        index_knowledge(MemoryConn(), FakeEmbedder(64), replace(settings, source_dir=tmp_path))
    with pytest.raises(ValueError):
        vector_literal([float('nan')], 1)
    with pytest.raises(ValueError):
        vector_literal([1.0], 2)


def test_real_corpus_no_duplicate_ids(settings):
    chunks = load_chunks(settings.source_dir)
    assert len(set(c.id for c in chunks)) == len(chunks)
