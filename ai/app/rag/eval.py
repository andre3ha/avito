"""Оценка recall@5 на размеченных вопросах аналитика (или примерах)."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from .search import search_knowledge


def evaluate(cases: list[dict], finder) -> dict:
    details = []
    for case in cases:
        matches = finder(case['query'], case['user_id'])
        # Совпадение требуемого doc_title и, если задано, track.
        expected_title = case['expected_doc_title']
        expected_track = case.get('expected_track')
        found = any(
            hit['doc_title'] == expected_title and
            (expected_track is None or hit['track'] == expected_track)
            for hit in matches[:5]
        )
        details.append({'query': case['query'], 'user_id': case['user_id'],
                        'expected_doc_title': expected_title, 'passed': found,
                        'retrieved': [h['doc_title'] for h in matches[:5]]})
    ok = sum(d['passed'] for d in details)
    return {'passed': ok, 'total': len(details), 'recall_at_5': round(ok / len(details), 4) if details else 0,
            'target_met': ok >= 13 if len(details) == 15 else None,
            'details': details}


def main():
    p = argparse.ArgumentParser(description='Evaluate 15 questions with a running backend, DB, embedder')
    p.add_argument('--questions', default='examples/questions.example.json')
    p.add_argument('--out', default='eval_report.json')
    args = p.parse_args()
    cases = json.loads(Path(args.questions).read_text(encoding='utf-8'))
    report = evaluate(cases, search_knowledge)
    Path(args.out).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f"Recall@5: {report['passed']}/{report['total']}, {report['recall_at_5']:.1%}")
    print('Saved:', args.out)


if __name__ == '__main__':
    main()
