from __future__ import annotations

from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class SourceChunk:
    id: str
    source: str
    doc_title: str
    section: str
    track: str
    role_tag: str
    content: str
    src_code: str
    # Команда, которой виден фрагмент: 'all' для общей базы, имя команды для ответов наставника.
    team: str = 'all'


@dataclass(frozen=True)
class UserProfile:
    id: str
    role: str
    track: str
    team: str = 'all'


@dataclass(frozen=True)
class SearchHit:
    content: str
    doc_title: str
    section: str
    track: str
    src_code: str
    score: float
    source: str

    def to_dict(self) -> dict:
        return asdict(self)
