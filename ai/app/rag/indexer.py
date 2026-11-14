"""CLI: python -m app.rag.indexer --rebuild / --if-empty."""
from __future__ import annotations

import argparse
import logging
from collections import defaultdict

from .chunker import load_chunks
from .config import Settings
from .db import connect, prepare_schema
from .embedder import Embedder, build_embedder

LOG = logging.getLogger(__name__)


def model_tag(settings: Settings) -> str:
    if settings.embedding_provider == 'ollama':
        return f'ollama:{settings.ollama_model}:{settings.embedding_dim}'
    if settings.embedding_provider == 'openrouter':
        return f'openrouter:{settings.openrouter_embedding_model}:{settings.embedding_dim}'
    return f'fake:{settings.embedding_dim}'


def vector_literal(vector: list[float], dimension: int) -> str:
    import math
    if len(vector) != dimension or not all(math.isfinite(float(v)) for v in vector):
        raise ValueError('Invalid embedding dimensions or non-finite value')
    return '[' + ','.join(format(float(v), '.10g') for v in vector) + ']'


def index_knowledge(conn, embedder: Embedder, settings: Settings, *, rebuild: bool = False,
                    if_empty: bool = False, batch_size: int = 24) -> int:
    """Атомарно заменяет chunks тех же source. При --rebuild очищает все источники."""
    prepare_schema(conn, settings.embedding_dim)
    with conn.cursor() as cur:
        cur.execute("SELECT value FROM kb_meta WHERE key = 'embedding_model'")
        row = cur.fetchone()
        previous = row[0] if row else None
        if previous and previous != model_tag(settings) and not rebuild:
            raise RuntimeError(f'Embedding model changed ({previous} -> {model_tag(settings)}). Run --rebuild')
        if if_empty:
            cur.execute('SELECT EXISTS(SELECT 1 FROM kb_chunks)')
            if cur.fetchone()[0]:
                LOG.info('Index not empty; skip startup indexing')
                return 0

    chunks = load_chunks(settings.source_dir)
    if not chunks:
        raise ValueError(f'No knowledge files in {settings.source_dir}')
    vectors: list[list[float]] = []
    # Сначала все эмбеддинги: при падении Ollama не теряем старую базу.
    for start in range(0, len(chunks), batch_size):
        batch = chunks[start:start + batch_size]
        result = embedder.embed([c.content for c in batch])
        if len(result) != len(batch):
            raise ValueError('Embedder returned wrong batch length')
        vectors.extend(result)
        LOG.info('Embedded %s/%s', min(start + batch_size, len(chunks)), len(chunks))

    # Вся замена в одной транзакции, без частично обновлённой базы знаний.
    with conn.transaction():
        with conn.cursor() as cur:
            if rebuild:
                cur.execute('DELETE FROM kb_chunks')
            else:
                sources = list({chunk.source for chunk in chunks})
                cur.execute('DELETE FROM kb_chunks WHERE source = ANY(%s::text[])', (sources,))
            for chunk, embedding in zip(chunks, vectors):
                cur.execute('''
                    INSERT INTO kb_chunks
                       (id, source, doc_title, section, track, role_tag, content, src_code, team, embedding)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::vector)
                ''', (chunk.id, chunk.source, chunk.doc_title, chunk.section,
                      chunk.track, chunk.role_tag, chunk.content, chunk.src_code, chunk.team,
                      vector_literal(embedding, settings.embedding_dim)))
            cur.execute('''
                INSERT INTO kb_meta(key, value) VALUES('embedding_model', %s)
                ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value
            ''', (model_tag(settings),))
    return len(chunks)


def main() -> None:
    parser = argparse.ArgumentParser(description='Index AI Buddy knowledge base into pgvector')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--rebuild', action='store_true', help='Rebuild all sources')
    group.add_argument('--if-empty', action='store_true', help='Index only if DB contains no chunks')
    parser.add_argument('--batch-size', type=int, default=24)
    parser.add_argument('--dry-run', action='store_true', help='Count and inspect chunks, no DB/API calls')
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format='%(levelname)s %(message)s')
    settings = Settings.from_env()
    if args.dry_run:
        chunks = load_chunks(settings.source_dir)
        by_source = defaultdict(int)
        by_role = defaultdict(int)
        by_track = defaultdict(int)
        for chunk in chunks:
            by_source[chunk.source] += 1
            by_role[chunk.role_tag] += 1
            by_track[chunk.track] += 1
        print('Всего фрагментов:', len(chunks))
        print('Источники:', dict(by_source))
        print('Роли:', dict(by_role))
        print('Треки:', dict(by_track))
        return
    if args.batch_size <= 0:
        parser.error('--batch-size must be positive')
    with connect(settings.database_url) as conn:
        count = index_knowledge(conn, build_embedder(settings), settings,
                                rebuild=args.rebuild, if_empty=args.if_empty, batch_size=args.batch_size)
    print(f'Indexed {count} chunks (provider: {model_tag(settings)})')


if __name__ == '__main__':
    main()
