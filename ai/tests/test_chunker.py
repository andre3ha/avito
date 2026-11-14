from pathlib import Path

import pytest

from app.rag.chunker import (chunk_checklist_json, chunk_markdown, chunk_tracks_json,
                             load_chunks, make_chunk, token_count)


def test_real_knowledge_corpus_is_indexed(settings):
    chunks = load_chunks(settings.source_dir)
    assert len(chunks) > 60
    assert {'Отгулы', 'Доступы по командам и трекам', 'Чек-лист новичка',
            'Первая неделя', 'Команда Payments', 'Инструменты',
            'Когда обращаться к наставнику'}.issubset({x.doc_title for x in chunks})
    assert len({x.id for x in chunks}) == len(chunks)
    assert all(c.content.startswith(c.doc_title + ' → ') for c in chunks)
    assert all(c.src_code in {'C','P','S','K','A'} for c in chunks)


def test_real_corpus_track_isolation(settings):
    chunks = load_chunks(settings.source_dir)
    firstweek = [c for c in chunks if c.doc_title == 'Первая неделя']
    assert any(c.track == 'backend-go' and 'avito-cli' in c.content for c in firstweek)
    assert any(c.track == 'frontend' for c in firstweek)
    assert any(c.track == 'qa' for c in firstweek)
    assert not any(c.track == 'all' and 'Android Studio' in c.content for c in chunks)


def test_real_checklist_mentor_role(settings):
    chunks = load_chunks(settings.source_dir)
    mentor = [c for c in chunks if c.doc_title == 'Чек-лист новичка' and c.role_tag == 'mentor']
    intern = [c for c in chunks if c.doc_title == 'Чек-лист новичка' and c.role_tag == 'all']
    assert mentor and intern
    assert any('Добавить стажёра' in c.content for c in mentor)
    assert all('Добавить стажёра во все нужные чаты' not in c.content for c in intern)


def test_closed_file_prefixes(tmp_path):
    (tmp_path / 'mentor__evaluate.md').write_text('# Оценка стажёра\n\nКритерии ревью', encoding='utf-8')
    (tmp_path / 'lead__hire.md').write_text('# Перевод в штат\n\nРешение руководителя', encoding='utf-8')
    (tmp_path / 'open.md').write_text('# Общие правила\n\nПривет', encoding='utf-8')
    chunks = load_chunks(tmp_path)
    assert {c.doc_title: c.role_tag for c in chunks} == {'Оценка стажёра':'mentor','Перевод в штат':'lead','Общие правила':'all'}


def test_track_access_one_chunk_per_permission():
    payload = {
        'tracks': [{'id': 'backend-go', 'name':'Backend, Go', 'src_code':'C',
                    'stack':['Go', 'PostgreSQL'],
                    'access':[{'system':'jira','level':'read','when':'W1','approver':'lead','src_code':'C'},
                              {'system':'grafana','level':'read','when':'W2','approver':'devops','src_code':'A'}],
                    'goals':[{'title':'Старт','steps':[{'name':'Поднять сервис','result':'Тесты проходят', 'tasks':[{'title':'Прогнать тесты', 'expected_result':'Тесты зелёные'}]}]}]}],
        'common': {'access':[{'system':'confluence','when':'W1','approver':'mentor','src_code':'C'}]},
        'meta':{'rights':'Запросить доступ через корпоративный сервис','src_code':'A'},
    }
    chunks = chunk_tracks_json('avito_tracks.json', payload)
    access = [c for c in chunks if 'Доступы' in c.section]
    assert len(access) == 3
    assert any(c.track == 'backend-go' and 'Кто согласует: lead' in c.content
               and 'Когда запрашивать: W1' in c.content and c.src_code == 'C' for c in chunks)
    assert any(c.track == 'all' and 'confluence' in c.content for c in chunks)
    assert any('Тесты проходят' in c.content for c in chunks)
    assert any('Тесты зелёные' in c.content and 'Прогнать тесты' in c.section for c in chunks)


def test_checklist_json_roles():
    chunks = chunk_checklist_json('avito_checklist.json', {
        'items':[{'title':'Войти в Jira', 'role':'intern', 'when':'W1'},
                 {'title':'Назначить 1:1', 'role':'mentor', 'when':'W1'},
                 {'title':'Совместный созвон', 'role':'intern+mentor'}]})
    assert [(c.role_tag, c.section) for c in chunks] == [
        ('all','Общее → items → Войти в Jira'),
        ('mentor','Общее → items → Назначить 1:1'),
        ('all','Общее → items → Совместный созвон')]


def test_long_markdown_chunking_and_overlap():
    text = '# Инструкция\n\n' + ' '.join(f'Фраза {x}.' for x in range(1200))
    chunks = chunk_markdown('open.md', text, max_tokens=150, overlap=15)
    assert len(chunks) >= 5
    assert all(c.role_tag == 'all' for c in chunks)
    assert all(token_count(c.content) <= 170 for c in chunks)


def test_unsupported_missing_track_is_not_public():
    doc = '''# База знаний AI-buddy: 7 документов
## Документ 1. Отгулы
Порядок оформления.
## Документ 6. Инструменты
### Разработка
| Инструмент | Где нужен |
| --- | --- |
| Секретный сервис | Неизвестный трек |
'''
    chunks = chunk_markdown('some.md', doc)
    assert not any('Секретный сервис' in c.content for c in chunks)
