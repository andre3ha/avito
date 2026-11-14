import json
from pathlib import Path

from app.rag.eval import evaluate


def test_eval_accepts_15_cases_and_scoring():
    cases = json.loads((Path(__file__).parent / 'data' / 'questions.example.json').read_text(encoding='utf-8'))
    assert len(cases) == 15
    def finder(query, user_id):
        expected = next(x for x in cases if x['query'] == query)
        return [{'doc_title':expected['expected_doc_title'], 'track':expected.get('expected_track','all')}]
    report = evaluate(cases, finder)
    assert report['passed'] == 15
    assert report['target_met'] is True


def test_eval_not_found():
    report = evaluate([{'query':'x','user_id':'intern-1','expected_doc_title':'Отгулы'}], lambda q,u: [])
    assert report['passed'] == 0 and report['target_met'] is None
