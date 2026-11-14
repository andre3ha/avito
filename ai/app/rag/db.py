from __future__ import annotations

from contextlib import contextmanager


def connect(dsn: str):
    try:
        import psycopg
        from pgvector.psycopg import register_vector
    except ImportError as exc:
        raise RuntimeError('Install dependencies: pip install -r requirements.txt') from exc
    conn = psycopg.connect(dsn)
    # Register after CREATE EXTENSION in prepare_schema, чтобы не нарушить транзакцию.
    return conn


def prepare_schema(conn, dimension: int):
    if not 1 <= dimension <= 4096:
        raise ValueError('EMBEDDING_DIM must be within 1..4096 for HNSW vector indexing')
    from pgvector.psycopg import register_vector

    with conn.cursor() as cur:
        cur.execute('CREATE EXTENSION IF NOT EXISTS vector')
    register_vector(conn)
    with conn.cursor() as cur:
        # Dimension is validated above and interpolated only as an integer.
        cur.execute(f'''
            CREATE TABLE IF NOT EXISTS kb_chunks (
                id TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                doc_title TEXT NOT NULL,
                section TEXT NOT NULL,
                track TEXT NOT NULL,
                role_tag TEXT NOT NULL CHECK (role_tag IN ('all', 'mentor', 'lead')),
                content TEXT NOT NULL,
                src_code TEXT NOT NULL CHECK (src_code IN ('C', 'P', 'S', 'K', 'A', 'M')),
                team TEXT NOT NULL DEFAULT 'all',
                embedding vector({dimension}) NOT NULL,
                tsv tsvector GENERATED ALWAYS AS (to_tsvector('russian', content)) STORED,
                created_at timestamptz NOT NULL DEFAULT NOW()
            )
        ''')
        cur.execute('CREATE INDEX IF NOT EXISTS kb_chunks_embedding_hnsw ON kb_chunks USING hnsw (embedding vector_cosine_ops)')
        cur.execute('CREATE INDEX IF NOT EXISTS kb_chunks_tsv_gin ON kb_chunks USING gin (tsv)')
        cur.execute('CREATE INDEX IF NOT EXISTS kb_chunks_visibility ON kb_chunks (role_tag, track)')
        cur.execute('CREATE INDEX IF NOT EXISTS kb_chunks_source ON kb_chunks (source)')
        # Обновление уже созданной базы: команда фрагмента и метка M (ответ наставника).
        cur.execute("ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS team TEXT NOT NULL DEFAULT 'all'")
        cur.execute("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'kb_chunks_src_code_check'")
        row = cur.fetchone()
        if row is None or "'M'" not in row[0]:
            cur.execute('ALTER TABLE kb_chunks DROP CONSTRAINT IF EXISTS kb_chunks_src_code_check')
            cur.execute("ALTER TABLE kb_chunks ADD CONSTRAINT kb_chunks_src_code_check "
                        "CHECK (src_code IN ('C', 'P', 'S', 'K', 'A', 'M'))")
        cur.execute('CREATE INDEX IF NOT EXISTS kb_chunks_team ON kb_chunks (team)')
        cur.execute('CREATE TABLE IF NOT EXISTS kb_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    conn.commit()
