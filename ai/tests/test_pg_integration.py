"""Запускать только с TEST_DATABASE_URL отдельной ИСПЫТАТЕЛЬНОЙ БД.

Команда: TEST_DATABASE_URL=postgresql://... pytest -m integration
Тест УДАЛЯЕТ строки kb_chunks в указанной испытательной БД.
"""
import os
from dataclasses import replace

import pytest

from app.rag.config import Settings
from app.rag.db import connect
from app.rag.embedder import FakeEmbedder
from app.rag.indexer import index_knowledge
from app.rag.models import UserProfile
from app.rag.search import search_from_profile


@pytest.mark.integration
def test_real_pgvector_role_and_track_filtering(tmp_path, settings):
    dsn = os.environ.get('TEST_DATABASE_URL')
    if not dsn:
        pytest.skip('No separate TEST_DATABASE_URL supplied')
    (tmp_path / 'open.md').write_text('# Открытая база\n\nГде находится Jira? В проекте команды.', encoding='utf-8')
    (tmp_path / 'mentor__hidden.md').write_text('# Секреты наставника\n\nЗарплата специальное слово уникальный ключ.', encoding='utf-8')
    (tmp_path / 'lead__hidden.md').write_text('# Закрыто для руководителя\n\nПеревод в штат специальное слово.', encoding='utf-8')
    s = replace(settings, source_dir=tmp_path, database_url=dsn, min_vector_similarity=0.75)
    em = FakeEmbedder(64)
    with connect(dsn) as conn:
        index_knowledge(conn, em, s, rebuild=True)
        intern = UserProfile('intern-1','intern','backend-go')
        mentor = UserProfile('mentor-1','mentor','all')
        lead = UserProfile('lead-1','lead','all')
        own = search_from_profile('Где Jira?', intern, conn, em, s)
        assert any(h.doc_title == 'Открытая база' for h in own)
        hidden = search_from_profile('Зарплата специальное слово уникальный ключ', intern, conn, em, s)
        assert not any(h.doc_title == 'Секреты наставника' for h in hidden)
        result = search_from_profile('Зарплата специальное слово уникальный ключ', mentor, conn, em, s)
        assert any(h.doc_title == 'Секреты наставника' for h in result)
        result = search_from_profile('Перевод в штат специальное слово', lead, conn, em, s)
        assert any(h.doc_title == 'Закрыто для руководителя' for h in result)
