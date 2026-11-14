#!/usr/bin/env python3
"""Проверяет, что каждый тест, на который ссылаются SDD-спецификации (openspec/specs/*/spec.md,
строки «Проверяется: …»), существует в коде. Запуск из корня репозитория:

    python3 scripts/check_spec_traceability.py
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REF = re.compile(r"^- Проверяется: `(.+)`$")


def exists(ref: str) -> bool:
    if " — «" in ref:  # frontend/tests/x.test.js — «название теста» (может быть обрезано многоточием)
        path, title = ref.split(" — «", 1)
        title = title.rstrip("»").rstrip("…")
        f = ROOT / path
        return f.is_file() and title in f.read_text(encoding="utf-8")
    path, _, name = ref.partition("::")
    f = ROOT / path
    if not f.is_file() or not name:
        return False
    text = f.read_text(encoding="utf-8")
    if path.endswith(".go"):
        return re.search(rf"^func {re.escape(name)}\(t \*testing\.T\)", text, re.M) is not None
    return re.search(rf"^(async )?def {re.escape(name)}\(", text, re.M) is not None


def main() -> int:
    refs, missing = 0, []
    for spec in sorted((ROOT / "openspec" / "specs").glob("*/spec.md")):
        for line in spec.read_text(encoding="utf-8").splitlines():
            m = REF.match(line.strip())
            if m:
                refs += 1
                if not exists(m.group(1)):
                    missing.append(f"{spec.parent.name}: {m.group(1)}")
    if missing:
        print("Нет тестов для ссылок:\n  " + "\n  ".join(missing))
        return 1
    print(f"OK: {refs} ссылок на тесты, все существуют")
    return 0


if __name__ == "__main__":
    sys.exit(main())
