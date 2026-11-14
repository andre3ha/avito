from dataclasses import replace
from pathlib import Path

import pytest

from app.rag.config import Settings


@pytest.fixture
def settings():
    base = Settings.from_env()
    # Ключи из локального ai/.env не должны влиять на тесты.
    return replace(base, source_dir=Path(__file__).parents[1] / 'app' / 'rag' / 'sources',
                   embedding_provider='fake', embedding_dim=64,
                   openrouter_api_key='', openrouter_embedding_model='')
