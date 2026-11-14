"""Преобразование текста в эмбеддинги. Fake -- исключительно для офлайн-тестов."""
from __future__ import annotations

import hashlib
import math
import re
from typing import Protocol

import requests

from .config import Settings


class Embedder(Protocol):
    dimension: int

    def embed(self, texts: list[str]) -> list[list[float]]: ...


def _validate_vectors(vectors: list[list[float]], count: int, dim: int) -> list[list[float]]:
    if len(vectors) != count:
        raise ValueError(f'Embedding API returned {len(vectors)} vectors; expected {count}')
    for vector in vectors:
        if len(vector) != dim:
            raise ValueError(f'Embedding dimension mismatch: {len(vector)} != {dim}')
        if not all(isinstance(v, (float, int)) and math.isfinite(v) for v in vector):
            raise ValueError('Embedding contains non-finite or non-numeric values')
    return vectors


class OllamaEmbedder:
    def __init__(self, url: str, model: str = 'bge-m3', dimension: int = 1024, timeout: int = 60):
        self.url = url.rstrip('/')
        self.model = model
        self.dimension = dimension
        self.timeout = timeout

    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        response = requests.post(f'{self.url}/api/embed', json={'model': self.model, 'input': texts}, timeout=self.timeout)
        response.raise_for_status()
        return _validate_vectors(response.json()['embeddings'], len(texts), self.dimension)


class OpenRouterEmbedder:
    """OpenRouter доступен как опция, лишь если аккаунт поддерживает embedding-модель."""
    def __init__(self, api_key: str, model: str, dimension: int, timeout: int = 60):
        if not api_key or not model:
            raise ValueError('OPENROUTER_API_KEY and OPENROUTER_EMBEDDING_MODEL must be set')
        self.key = api_key
        self.model = model
        self.dimension = dimension
        self.timeout = timeout

    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        response = requests.post(
            'https://openrouter.ai/api/v1/embeddings',
            headers={'Authorization': f'Bearer {self.key}'},
            json={'model': self.model, 'input': texts},
            timeout=self.timeout,
        )
        response.raise_for_status()
        data = sorted(response.json()['data'], key=lambda x: x.get('index', 0))
        return _validate_vectors([d['embedding'] for d in data], len(texts), self.dimension)


class FakeEmbedder:
    """Воспроизводимые хэш-эмбеддинги; не являются заменой bge-m3 по качеству."""
    def __init__(self, dimension: int = 1024):
        self.dimension = dimension

    def embed(self, texts: list[str]) -> list[list[float]]:
        result = []
        for text in texts:
            vector = [0.0] * self.dimension
            tokens = re.findall(r'\w+', text.lower(), flags=re.UNICODE)
            for token in tokens:
                digest = hashlib.sha256(token.encode('utf-8')).digest()
                bucket = int.from_bytes(digest[:4], 'little') % self.dimension
                vector[bucket] += 1.0
            norm = math.sqrt(sum(v * v for v in vector))
            result.append([v / norm for v in vector] if norm else vector)
        return result


def build_embedder(settings: Settings) -> Embedder:
    if settings.embedding_provider == 'ollama':
        return OllamaEmbedder(settings.ollama_url, settings.ollama_model, settings.embedding_dim, settings.timeout)
    if settings.embedding_provider == 'openrouter':
        return OpenRouterEmbedder(
            settings.openrouter_api_key, settings.openrouter_embedding_model,
            settings.embedding_dim, settings.timeout,
        )
    if settings.embedding_provider == 'fake':
        return FakeEmbedder(settings.embedding_dim)
    raise ValueError(f'Unknown EMBEDDING_PROVIDER: {settings.embedding_provider}')
