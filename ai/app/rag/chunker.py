"""Смысловая индексация JSON и Markdown с метками track/role_tag/src_code."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any, Iterable

from .models import SourceChunk

# Реальные id трёх тестовых пользователей в Go README: backend-go, frontend, qa.
# Для остальных направлений id -- предварительные; при появлении avito_tracks.json
# используйте только его канонические id.
TRACK_NAMES = {
    'Backend, Go': 'backend-go',
    'Backend, Python': 'backend-python',
    'Frontend': 'frontend',
    'QA': 'qa',
    'Android': 'android',
    'iOS': 'ios',
    'Backend Bootcamp (Go)': 'backend-bootcamp-go',
    'Аналитик (стажировка)': 'analyst',
    'Analyst Bootcamp: Продуктовая аналитика': 'analyst-product',
    'Analyst Bootcamp: BI-разработка': 'analyst-bi',
    'Data Science (стажировка): классический ML и платформа': 'ds-classic',
    'Data Science (стажировка): LLM-команды': 'ds-llm',
    'DS Bootcamp: Классический ML': 'ds-bootcamp-classic',
    'DS Bootcamp: NLP и LLM': 'ds-bootcamp-nlp',
    'DS Bootcamp: CV (OCR)': 'ds-bootcamp-cv',
    'DS Research': 'ds-research',
    'Продакт-менеджер (стажировка)': 'product',
    'Продакт-менеджер (буткемп)': 'product-bootcamp',
    'Design Bootcamp: UX-исследования': 'design-ux-research',
    'Design Bootcamp: Дизайн продукта': 'design-product',
    'Design Bootcamp: UX-редакция': 'design-ux-writing',
    'Design Bootcamp: Коммуникационный дизайн': 'design-comms',
    'Talent Research Center: Market Intelligence': 'talent-intelligence',
    'Talent Research Center: Research': 'talent-research',
    'Сорсинг-центр': 'sourcing',
    "Leader's Journey: Business Development": 'leader-business',
    "Leader's Journey: Marketing": 'leader-marketing',
}

GROUPS = {
    'Разработка': ['Backend, Go', 'Backend, Python', 'Frontend', 'QA', 'Android', 'iOS', 'Backend Bootcamp (Go)'],
    'Аналитика': ['Аналитик (стажировка)', 'Analyst Bootcamp: Продуктовая аналитика', 'Analyst Bootcamp: BI-разработка'],
    'Data Science': [name for name in TRACK_NAMES if name.startswith(('Data Science', 'DS Bootcamp', 'DS Research'))],
    'Продукт': [name for name in TRACK_NAMES if name.startswith('Продакт-менеджер')],
    'Дизайн': [name for name in TRACK_NAMES if name.startswith('Design Bootcamp')],
    'Нетехнические': [name for name in TRACK_NAMES if name.startswith(('Talent Research', 'Сорсинг', "Leader's Journey"))],
}

HEAD = re.compile(r'^#{1,4}\s+(.+?)\s*$', re.M)
DOC_HEADING = re.compile(r'^## Документ \d+\.\s*(.+?)\s*$', re.M)
WORD = re.compile(r'\w+|[^\w\s]', re.UNICODE)
TABLE_SEPARATOR = re.compile(r'^\s*\|?\s*:?-{2,}')


def token_count(text: str) -> int:
    """Грубая оценка токенов без зависимости от токенизатора эмбеддера."""
    return len(WORD.findall(text))


def chunk_id(source: str, doc_title: str, section: str, track: str, role: str, content: str) -> str:
    data = '\x1f'.join([source, doc_title, section, track, role, content]).encode('utf-8')
    return hashlib.sha256(data).hexdigest()[:32]


def make_chunk(source: str, title: str, section: str, track: str, role: str, body: str, code: str) -> SourceChunk:
    content = f'{title} → {section}\n{body.strip()}'
    return SourceChunk(chunk_id(source, title, section, track, role, content), source, title, section,
                       track, role, content, code if code in 'CPSKA' and len(code) == 1 else 'A')


def _code(text: str, default: str = 'A') -> str:
    matches = re.findall(r'\(([CPSKA])\)|\*\*([CPSKA])\*\*', text)
    found = {a or b for a, b in matches}
    if 'A' in found or len(found) > 1:
        return 'A'  # смешанные подтверждённые/модельные сведения -- консервативно A
    return next(iter(found)) if found else default


def _table_rows(block: list[str]) -> Iterable[tuple[str, list[str], list[str]]]:
    """(текстовый контент, заголовки таблицы, значения строки)."""
    head = [x.strip() for x in block[0].strip().strip('|').split('|')]
    for row in block[1:]:
        if not row.strip().startswith('|') or TABLE_SEPARATOR.match(row):
            continue
        vals = [x.strip() for x in row.strip().strip('|').split('|')]
        if len(vals) != len(head):
            continue
        pairs = [f'{k}: {v}' for k, v in zip(head, vals) if k and v]
        yield '; '.join(pairs), head, vals


def _split_blocks(text: str) -> Iterable[tuple[str, list[str], list[str]]]:
    """Атомарные блоки, табличные строки становятся самостоятельными фактами."""
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        if not lines[i].strip():
            i += 1
            continue
        if lines[i].lstrip().startswith('|'):
            rows = []
            while i < len(lines) and lines[i].lstrip().startswith('|'):
                rows.append(lines[i].strip())
                i += 1
            if len(rows) >= 3:
                yield from _table_rows(rows)
            else:
                yield '\n'.join(rows), [], []
        else:
            block = []
            while i < len(lines) and lines[i].strip() and not lines[i].lstrip().startswith('|'):
                block.append(lines[i].strip())
                i += 1
            yield '\n'.join(block), [], []


def _table_tracks(section: str, heading: list[str], vals: list[str], inherited: str) -> list[str]:
    if inherited != 'all':
        return [inherited]
    if 'Где нужен' not in heading:
        return ['all']
    needed = vals[heading.index('Где нужен')]
    if section not in GROUPS:
        return ['all']
    group = GROUPS[section]
    if re.match(r'^\d+ из \d+ направлен', needed):
        return [TRACK_NAMES[n] for n in group]
    names = [n for n in group if n in needed]
    return [TRACK_NAMES[n] for n in names] if names else []  # не делаем данные других треков публичными


def _row_role(doc: str, heading: list[str], vals: list[str], inherited_role: str) -> str:
    if inherited_role != 'all':
        return inherited_role
    if doc != 'Чек-лист новичка' or 'Для кого' not in heading:
        return 'all'
    who = vals[heading.index('Для кого')].lower()
    if 'стажёр' in who:
        return 'all'
    if 'наставник' in who:
        return 'mentor'
    if 'руководитель' in who:
        return 'lead'
    return 'all'


def _split_long(text: str, max_tokens: int) -> list[str]:
    if token_count(text) <= max_tokens:
        return [text]
    # Не отрезаем слова посреди строки: сначала предложения, потом слова.
    units = re.split(r'(?<=[.!?])\s+|\n(?=[-•])', text)
    out, buf = [], ''
    for unit in units:
        if token_count(unit) > max_tokens:
            words = unit.split()
            for start in range(0, len(words), max_tokens // 2):
                if buf:
                    out.append(buf)
                    buf = ''
                out.append(' '.join(words[start:start + max_tokens // 2]))
        elif token_count(buf + '\n' + unit) > max_tokens and buf:
            out.append(buf)
            buf = unit
        else:
            buf = (buf + '\n' + unit).strip()
    if buf:
        out.append(buf)
    return out


def _merge_atoms(source: str, doc: str, section: str, atoms: list[tuple[str, str, str, str]],
                 max_tokens: int, overlap: int) -> list[SourceChunk]:
    """Группируем соседние факты только при одинаковых track и role."""
    chunks: list[SourceChunk] = []
    state: tuple[str, str, str] | None = None
    parts: list[str] = []

    def flush():
        nonlocal parts
        if parts and state is not None:
            chunks.append(make_chunk(source, doc, section, state[0], state[1], '\n'.join(parts), state[2]))
        parts = []

    for text, track, role, src_code in atoms:
        key = (track, role, src_code)
        for unit in _split_long(text, max_tokens - token_count(doc + section) - 7):
            if state != key:
                flush()
                state = key
            if parts and token_count('\n'.join(parts) + '\n' + unit) > max_tokens:
                previous = list(parts)
                flush()
                # Перекрытие полезно для сплошного текста, но табличные атомы
                # лучше не дублировать, иначе поисковая выдача засоряется.
                if not ('; ' in previous[-1] or '; ' in unit):
                    tail = ' '.join(previous[-1].split()[-overlap:]) if overlap else ''
                    if tail:
                        parts.append(tail)
            parts.append(unit)
    flush()
    return chunks


def chunk_markdown(source: str, text: str, max_tokens: int = 450, overlap: int = 50,
                   default_role: str = 'all') -> list[SourceChunk]:
    if max_tokens < 100 or overlap >= max_tokens:
        raise ValueError('Invalid chunking limits')
    chunks: list[SourceChunk] = []
    if '## Документ 1.' in text:
        heads = list(DOC_HEADING.finditer(text))
        # Вводная политика ассистента (не содержащая разрешения на доступы).
        preface = text[:heads[0].start()]
        chunks.extend(_chunk_document(source, 'Правила ответа AI-buddy', preface, max_tokens, overlap, default_role))
        for i, m in enumerate(heads):
            stop = heads[i + 1].start() if i + 1 < len(heads) else len(text)
            chunks.extend(_chunk_document(source, m.group(1), text[m.end():stop], max_tokens, overlap, default_role))
    else:
        title = next((m.group(1) for m in HEAD.finditer(text)), Path(source).stem)
        chunks.extend(_chunk_document(source, title, text, max_tokens, overlap, default_role))
    return chunks


def _chunk_document(source: str, doc: str, text: str, max_tokens: int, overlap: int,
                    role: str) -> list[SourceChunk]:
    # При смене заголовка меняем section, не смешиваем факты разных секций.
    headings = list(re.finditer(r'^###\s+(.+?)\s*$', text, re.M))
    sections = [(doc, text[:headings[0].start()] if headings else text)]
    for i, m in enumerate(headings):
        end = headings[i + 1].start() if i + 1 < len(headings) else len(text)
        sections.append((m.group(1), text[m.end():end]))
    result: list[SourceChunk] = []
    for section, body in sections:
        inherited_track = TRACK_NAMES.get(section, 'all') if doc == 'Первая неделя' else 'all'
        atoms = []
        for fact, cols, vals in _split_blocks(body):
            if not fact:
                continue
            role_tag = _row_role(doc, cols, vals, role)
            tracks = _table_tracks(section, cols, vals, inherited_track) if doc == 'Инструменты' else [inherited_track]
            # Удалённые/неизвестные сопоставления не должны попадать в all.
            for track in tracks:
                code = _code(fact, 'C' if doc == 'Чек-лист новичка' else 'A')
                if doc == 'Команда Payments' and code != 'A':
                    code = 'A'  # персоналии/встречи именно демонстрационные
                atoms.append((fact, track, role_tag, code))
        if doc == 'Инструменты' and section in GROUPS:
            # Таблица чередует треки построчно. Соберём факты каждого трека
            # вместе, чтобы куски Markdown были ближе к целевым 300-500 токенам.
            by_visibility = {}
            for fact, track, role_tag, code in atoms:
                by_visibility.setdefault((track, role_tag, code), []).append((fact, track, role_tag, code))
            atoms = [atom for group in by_visibility.values() for atom in group]
        result.extend(_merge_atoms(source, doc, section, atoms, max_tokens, overlap))
    return result


def _str(value: Any) -> str:
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def _entry_title(obj: Any, fallback: str) -> str:
    if not isinstance(obj, dict):
        return fallback
    for k in ('name', 'title', 'system', 'resource', 'id', 'label'):
        if obj.get(k):
            return _str(obj[k])
    return fallback


def _json_fact(obj: Any) -> str:
    if not isinstance(obj, dict):
        return _str(obj)
    labels = {'when': 'Когда запрашивать', 'approver': 'Кто согласует', 'level': 'Уровень прав',
              'owner': 'Кто выдаёт', 'result': 'Ожидаемый результат', 'expected_result': 'Ожидаемый результат',
              'reason': 'Обоснование', 'why': 'Зачем'}
    return '\n'.join(f'{labels.get(k, k)}: {_str(v)}' for k, v in obj.items() if k not in ('src_code', 'source_code'))


def _src(obj: Any, default: str = 'A') -> str:
    if isinstance(obj, dict):
        value = obj.get('src_code') or obj.get('source_code') or default
        return value if isinstance(value, str) and value in {'A', 'C', 'P', 'S', 'K'} else 'A'
    return default


def _iter_named(data: Any) -> Iterable[tuple[str, Any]]:
    if isinstance(data, list):
        for n, item in enumerate(data):
            yield _entry_title(item, f'Пункт {n + 1}'), item
    elif isinstance(data, dict):
        for key, item in data.items():
            yield _entry_title(item, str(key)), item


def chunk_tracks_json(source: str, data: dict) -> list[SourceChunk]:
    result = []
    tracks = data.get('tracks', [])
    for key, track in _iter_named(tracks):
        if not isinstance(track, dict):
            continue
        tid = str(track.get('id') or key)
        name = str(track.get('name') or key)
        card = {k: v for k, v in track.items() if k not in {'access', 'goals', 'steps', 'periods', 'tasks'}}
        if card:
            result.append(make_chunk(source, name, 'Карточка трека', tid, 'all', _json_fact(card), _src(track)))
        for label, access in _iter_named(track.get('access', [])):
            # Отдельный кусок на КАЖДЫЙ доступ, включая when и approver.
            result.append(make_chunk(source, name, f'Доступы → {label}', tid, 'all',
                                     _json_fact(access), _src(access, _src(track))))
        nested = ('periods', 'goals', 'steps', 'tasks', 'subtasks')
        def walk_learning(item: Any, hierarchy: str, parent_code: str) -> None:
            if isinstance(item, dict):
                data_only = {k: v for k, v in item.items() if k not in nested}
                if data_only:
                    result.append(make_chunk(source, name, hierarchy, tid, 'all',
                                             _json_fact(data_only), _src(item, parent_code)))
                for subfield in nested:
                    for subname, child in _iter_named(item.get(subfield, [])):
                        walk_learning(child, f'{hierarchy} → {subname}', _src(item, parent_code))
            else:
                result.append(make_chunk(source, name, hierarchy, tid, 'all',
                                         _json_fact(item), parent_code))

        for field in ('goals', 'periods', 'steps', 'tasks'):
            for title, item in _iter_named(track.get(field, [])):
                walk_learning(item, f'{field} → {title}', _src(track))
    common = data.get('common', {})
    if isinstance(common, dict):
        for label, item in _iter_named(common.get('access', [])):
            result.append(make_chunk(source, 'Общее для всех треков', f'Доступы → {label}', 'all', 'all',
                                     _json_fact(item), _src(item, _src(common))))
        for k, v in common.items():
            if k != 'access':
                result.append(make_chunk(source, 'Общее для всех треков', k, 'all', 'all',
                                         _json_fact(v), _src(common)))
    meta = data.get('meta', {})
    if isinstance(meta, dict) and meta.get('rights'):
        result.append(make_chunk(source, 'Процесс заявки на доступ', 'meta.rights', 'all', 'all',
                                 _json_fact(meta['rights']), _src(meta)))
    return result


def _checklist_role(obj: dict) -> str:
    parts = ' '.join(str(obj.get(k, '')) for k in ('role', 'who', 'for', 'actor', 'assigned_to')).lower()
    if ('mentor' in parts or 'наставник' in parts) and not ('intern' in parts or 'стажёр' in parts):
        return 'mentor'
    if ('lead' in parts or 'руководитель' in parts) and not ('intern' in parts or 'стажёр' in parts):
        return 'lead'
    return 'all'


def chunk_checklist_json(source: str, data: Any) -> list[SourceChunk]:
    """Поддерживает списки, вложенные группы и отдельные роли."""
    result = []
    def visit(node: Any, path: list[str], inherited_role: str = 'all', inherited_track: str = 'all'):
        if isinstance(node, list):
            for i, item in enumerate(node):
                visit(item, path + [_entry_title(item, f'Пункт {i + 1}')], inherited_role, inherited_track)
        elif isinstance(node, dict):
            role = _checklist_role(node)
            if role == 'all':
                role = inherited_role
            track = str(node.get('track') or inherited_track)
            children = ('items', 'tasks', 'sections', 'categories', 'checklist', 'steps')
            fields = {k: v for k, v in node.items() if k not in children and not isinstance(v, (dict, list))}
            if fields and ('title' in fields or 'name' in fields or 'text' in fields or 'description' in fields):
                result.append(make_chunk(source, 'Чек-лист', ' → '.join(path), track, role, _json_fact(fields), _src(node, 'C')))
            for key in children:
                if key in node:
                    visit(node[key], path + [key], role, track)
            # Словарь со свободными названиями категорий без стандартных ключей.
            for key, value in node.items():
                if key not in children and isinstance(value, (list, dict)):
                    visit(value, path + [key], role, track)
        elif isinstance(node, str) and node.strip():
            result.append(make_chunk(source, 'Чек-лист', ' → '.join(path), inherited_track,
                                     inherited_role, node, 'C'))
    visit(data, ['Общее'])
    return result


def load_chunks(source_dir: Path) -> list[SourceChunk]:
    """Индексируются только переданные файлы, закрытые -- по префиксу имени."""
    out: list[SourceChunk] = []
    for path in sorted(source_dir.rglob('*')):
        if not path.is_file() or path.name.lower() == 'readme.md':
            continue
        relative = path.relative_to(source_dir).as_posix()
        if path.suffix.lower() == '.md':
            if path.name.startswith('lead__'):
                role = 'lead'
            elif path.name.startswith('mentor__') or path.parent.name == 'private':
                role = 'mentor'
            else:
                role = 'all'
            out.extend(chunk_markdown(relative, path.read_text(encoding='utf-8'), default_role=role))
        elif path.name == 'avito_tracks.json':
            out.extend(chunk_tracks_json(relative, json.loads(path.read_text(encoding='utf-8'))))
        elif path.name == 'avito_checklist.json':
            out.extend(chunk_checklist_json(relative, json.loads(path.read_text(encoding='utf-8'))))
    # Контроль дубликатов в одном и том же файле.
    return list({chunk.id: chunk for chunk in out}.values())
