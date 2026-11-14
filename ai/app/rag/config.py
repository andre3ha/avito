from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    database_url: str
    api_url: str
    source_dir: Path
    embedding_provider: str
    embedding_dim: int
    ollama_url: str
    ollama_model: str
    openrouter_api_key: str
    openrouter_embedding_model: str
    min_vector_similarity: float
    min_rrf_score: float
    timeout: int

    @classmethod
    def from_env(cls) -> 'Settings':
        return cls(
            database_url=os.environ.get('DATABASE_URL', 'postgresql://buddy:buddy@localhost:55432/buddy'),
            api_url=os.environ.get('API_URL', 'http://localhost:8080').rstrip('/'),
            source_dir=Path(os.environ.get('RAG_SOURCE_DIR', str(Path(__file__).parent / 'sources'))),
            embedding_provider=os.environ.get('EMBEDDING_PROVIDER', 'ollama').lower(),
            embedding_dim=int(os.environ.get('EMBEDDING_DIM', '1024')),
            ollama_url=os.environ.get('OLLAMA_URL', 'http://localhost:11434').rstrip('/'),
            ollama_model=os.environ.get('OLLAMA_EMBEDDING_MODEL', 'bge-m3'),
            # Ключ для эмбеддингов: отдельный OPENROUTER_API_KEY или тот же LLM_API_KEY.
            openrouter_api_key=os.environ.get('OPENROUTER_API_KEY') or os.environ.get('LLM_API_KEY', ''),
            openrouter_embedding_model=os.environ.get('OPENROUTER_EMBEDDING_MODEL', ''),
            min_vector_similarity=float(os.environ.get('RAG_MIN_VECTOR_SIMILARITY', '0.35')),
            min_rrf_score=float(os.environ.get('RAG_MIN_RRF_SCORE', '0.015')),
            timeout=int(os.environ.get('RAG_HTTP_TIMEOUT', '60')),
        )
