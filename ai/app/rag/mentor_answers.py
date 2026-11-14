"""Петля знаний: ответы наставников → фрагменты базы знаний (метка источника M).

Наставник отвечает на вопрос стажёра и ставит галочку «добавить в базу знаний».
Бэкенд отдаёт такие ответы через GET /kb/mentor-answers только в пределах команды
пользователя, а здесь они превращаются во фрагменты kb_chunks. Синхронизация
ленивая: перед поиском досчитываются эмбеддинги только новых или изменённых ответов,
поэтому ответ становится доступен со следующего вопроса любого стажёра команды,
а после --rebuild индекса ответы восстанавливаются сами.
"""
from __future__ import annotations

import logging
from datetime import datetime
from typing import Any, Iterable

from .config import Settings
from .db import prepare_schema
from .embedder import Embedder
from .indexer import vector_literal
from .models import SourceChunk

LOG = logging.getLogger(__name__)

SOURCE = 'mentor_answer'
DOC_TITLE = 'Ответ наставника'
_schema_ready = False  # схему kb_chunks проверяем один раз на процесс, а не на каждый поиск


def _date(value: str | None) -> str:
    if not value:
        return ''
    try:
        return datetime.fromisoformat(value.replace('Z', '+00:00')).strftime('%d.%m.%Y')
    except ValueError:
        return value[:10]


def answer_chunk(answer: dict[str, Any]) -> SourceChunk:
    """Один ответ наставника — один фрагмент: вопрос и ответ вместе, чтобы поиск
    находил его и по формулировке стажёра, и по словам из ответа."""
    question = ' '.join(str(answer.get('question') or '').split())
    text = str(answer.get('answer') or '').strip()
    mentor = str(answer.get('mentor_name') or 'наставник').strip()
    when = _date(answer.get('answered_at'))
    short_q = question if len(question) <= 120 else question[:117] + '…'
    section = f'{mentor}{", " + when if when else ""}: {short_q}'
    return SourceChunk(
        id=f'{SOURCE}:{answer["id"]}',
        source=SOURCE,
        doc_title=DOC_TITLE,
        section=section,
        track='all',
        role_tag='all',
        content=f'Вопрос стажёра: {question}\nОтвет наставника ({mentor}): {text}',
        src_code='M',
        team=str(answer.get('team') or 'all'),
    )


def sync_mentor_answers(conn: Any, embedder: Embedder, settings: Settings,
                        answers: Iterable[dict[str, Any]]) -> int:
    """Добавляет в kb_chunks новые и изменённые ответы. Возвращает число записанных."""
    chunks = [answer_chunk(a) for a in answers if a.get('id') and str(a.get('answer') or '').strip()]
    if not chunks:
        return 0
    global _schema_ready
    if not _schema_ready:
        prepare_schema(conn, settings.embedding_dim)
        _schema_ready = True
    with conn.cursor() as cur:
        cur.execute('SELECT id, content, team FROM kb_chunks WHERE source = %s AND id = ANY(%s::text[])',
                    (SOURCE, [c.id for c in chunks]))
        known = {row[0]: (row[1], row[2]) for row in cur.fetchall()}
    fresh = [c for c in chunks if known.get(c.id) != (c.content, c.team)]
    if not fresh:
        return 0
    vectors = embedder.embed([c.content for c in fresh])
    if len(vectors) != len(fresh):
        raise ValueError('Embedder returned wrong batch length')
    with conn.transaction():
        with conn.cursor() as cur:
            for chunk, vector in zip(fresh, vectors):
                cur.execute('''
                    INSERT INTO kb_chunks
                       (id, source, doc_title, section, track, role_tag, content, src_code, team, embedding)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::vector)
                    ON CONFLICT (id) DO UPDATE SET
                       section = EXCLUDED.section, content = EXCLUDED.content,
                       team = EXCLUDED.team, embedding = EXCLUDED.embedding
                ''', (chunk.id, chunk.source, chunk.doc_title, chunk.section, chunk.track,
                      chunk.role_tag, chunk.content, chunk.src_code, chunk.team,
                      vector_literal(vector, settings.embedding_dim)))
    LOG.info('Mentor answers indexed: %s', len(fresh))
    return len(fresh)
