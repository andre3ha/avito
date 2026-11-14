"""Гибридный поиск: SQL-фильтры доступа → вектор/FTS топ-10 → RRF → топ-5."""
from __future__ import annotations

import argparse
import json
import logging
import re
from typing import Any

from .client import BackendClient
from .config import Settings
from .db import connect
from .embedder import Embedder, build_embedder
from .indexer import model_tag, vector_literal
from .mentor_answers import sync_mentor_answers
from .models import SearchHit, UserProfile

LOG = logging.getLogger(__name__)


def access_filter(user: UserProfile) -> tuple[str, list[Any]]:
    """Возвращает SQL-фильтр (НЕ из пользовательского текста!) и параметры."""
    teams = sorted({'all', user.team})
    if user.role == 'intern':
        return ("c.role_tag = 'all' AND c.track = ANY(%s::text[]) AND c.team = ANY(%s::text[])",
                [['all', user.track], teams])
    if user.role == 'mentor':
        return "c.role_tag IN ('all', 'mentor') AND c.team = ANY(%s::text[])", [teams]
    if user.role in ('lead', 'hr_bp'):
        return 'TRUE', []
    raise ValueError(f'Forbidden role: {user.role}')


def is_access_question(query: str) -> bool:
    """При вопросе о доступах отдаём приоритет структурированным access-карточкам."""
    return bool(re.search(r'доступ|прав[ао]|согласу|access', query, re.I))


def build_search_sql(profile: UserProfile, *, access_intent: bool = False) -> tuple[str, list[Any]]:
    where, filters = access_filter(profile)
    # Третья ветка поиска гарантирует наличие релевантных access-карточек среди кандидатов.
    priority_cte = f""", access_candidates AS (
            SELECT c.id, c.embedding <=> %s::vector AS distance
            FROM kb_chunks c
            WHERE {where} AND c.section ILIKE 'Доступы%%'
            ORDER BY distance, c.id
            LIMIT 10
        ), priority_top AS (
            SELECT id FROM access_candidates
        )""" if access_intent else ''
    priority_union = ' UNION SELECT id FROM priority_top' if access_intent else ''
    priority_bonus = " + CASE WHEN c.section ILIKE 'Доступы%%' THEN 0.025 ELSE 0 END" if access_intent else ''
    # Права применяются в SQL до всех трёх списков кандидатов.
    statement = f'''
        WITH v_candidates AS (
            SELECT c.id, c.embedding <=> %s::vector AS distance
            FROM kb_chunks c
            WHERE {where}
              AND (1.0 - (c.embedding <=> %s::vector)) >= %s
            ORDER BY c.embedding <=> %s::vector
            LIMIT 10
        ), vector_top AS (
            SELECT id, ROW_NUMBER() OVER (ORDER BY distance) AS pos FROM v_candidates
        ), l_candidates AS (
            SELECT c.id, ts_rank_cd(c.tsv, websearch_to_tsquery('russian', %s)) AS relevance
            FROM kb_chunks c
            WHERE {where} AND c.tsv @@ websearch_to_tsquery('russian', %s)
            ORDER BY relevance DESC, c.id
            LIMIT 10
        ), lexical_top AS (
            SELECT id, ROW_NUMBER() OVER (ORDER BY relevance DESC, id) AS pos FROM l_candidates
        ){priority_cte}, combined AS (
            SELECT id FROM vector_top UNION SELECT id FROM lexical_top{priority_union}
        ), ranked AS (
            SELECT c.content, c.doc_title, c.section, c.track, c.src_code, c.source,
                   (COALESCE(1.0/(60 + v.pos), 0.0) +
                    COALESCE(1.0/(60 + l.pos), 0.0){priority_bonus})::double precision AS score
            FROM combined x
            JOIN kb_chunks c ON c.id = x.id
            LEFT JOIN vector_top v ON v.id = x.id
            LEFT JOIN lexical_top l ON l.id = x.id
        )
        SELECT content, doc_title, section, track, src_code, score, source
        FROM ranked
        WHERE score >= %s
        ORDER BY score DESC, doc_title, section
        LIMIT 5
    '''
    return statement, filters


def search_from_profile(query: str, profile: UserProfile, conn: Any,
                        embedder: Embedder, settings: Settings) -> list[SearchHit]:
    if not query.strip():
        return []
    with conn.cursor() as cur:
        cur.execute("SELECT value FROM kb_meta WHERE key = 'embedding_model'")
        row = cur.fetchone()
        if row is None:
            raise RuntimeError('RAG index empty: run python -m app.rag.indexer --rebuild')
        if row[0] != model_tag(settings):
            raise RuntimeError(f'Embedding model changed: index={row[0]}, query={model_tag(settings)}')
    vector = embedder.embed([query])[0]
    literal = vector_literal(vector, settings.embedding_dim)
    access_intent = is_access_question(query)
    sql, access = build_search_sql(profile, access_intent=access_intent)
    params = [literal, *access, literal, settings.min_vector_similarity,
              literal, query, *access, query]
    if access_intent:
        params.extend([literal, *access])
    params.append(settings.min_rrf_score)
    with conn.cursor() as cur:
        cur.execute(sql, params)
        rows = cur.fetchall()
    return [SearchHit(content=r[0], doc_title=r[1], section=r[2], track=r[3],
                      src_code=r[4], score=float(r[5]), source=r[6]) for r in rows]


def search_knowledge(query: str, user: str | dict[str, Any], *, settings: Settings | None = None,
                     backend_client: BackendClient | None = None, embedder: Embedder | None = None,
                     connection: Any | None = None) -> list[dict[str, Any]]:
    """Интерфейс для ML-1.

    user='intern-1' либо {'id':'intern-1'}. Переданные role/track ИГНОРИРУЮТСЯ:
    права всегда берутся GET /me с X-User-ID, никогда из текста/параметров клиента.
    
    ТОЛЬКО в дев-прототипе: заголовок X-User-ID не является защищённой авторизацией.
    Продакшен должен проверять JWT на бэкенде и не доверять произвольному ID.
    """
    settings = settings or Settings.from_env()
    user_id = user if isinstance(user, str) else user.get('id')
    if not isinstance(user_id, str) or not user_id.strip():
        raise ValueError('Expected user id')
    client = backend_client or BackendClient(settings.api_url)
    profile = client.get_me(user_id)
    embedder = embedder or build_embedder(settings)
    # Петля знаний: ответы наставников команды, которых ещё нет в индексе.
    # Сбой здесь не должен ломать поиск по основной базе знаний.
    answers: list[dict[str, Any]] = []
    fetch = getattr(client, 'get_mentor_answers', None)
    if fetch is not None:
        try:
            answers = fetch(user_id)
        except Exception as exc:  # noqa: BLE001 — бэкенд недоступен, ищем по тому, что есть
            LOG.warning('Mentor answers unavailable: %s', exc)

    def run(conn: Any) -> list[SearchHit]:
        if answers:
            try:
                sync_mentor_answers(conn, embedder, settings, answers)
            except Exception as exc:  # noqa: BLE001
                LOG.warning('Mentor answers sync failed: %s', exc)
                rollback = getattr(conn, 'rollback', None)
                if rollback:
                    rollback()
        return search_from_profile(query, profile, conn, embedder, settings)

    if connection is not None:
        hits = run(connection)
    else:
        with connect(settings.database_url) as conn:
            hits = run(conn)
    return [h.to_dict() for h in hits]


def main() -> None:
    parser = argparse.ArgumentParser(description='RAG search via backend GET /me')
    parser.add_argument('--user-id', required=True)
    parser.add_argument('--query', required=True)
    args = parser.parse_args()
    print(json.dumps(search_knowledge(args.query, args.user_id), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
