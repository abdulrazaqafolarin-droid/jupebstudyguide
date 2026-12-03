#!/usr/bin/env python3
"""Import the quarantined JAMB source rows for manual correction.

The preparation step keeps questions that cannot be auto-graded out of the
ready bank (missing answer, fewer than four options, empty option text). The
reference sheet still counts those rows, and JAMB administrators can repair
them in the question manager. This script inserts them as published,
unanswerable rows without an answer key, so they appear in the bank and in the
admin queue instead of silently disappearing.

Usage:
    python scripts/jamb-import/import_excluded_questions.py
    python scripts/jamb-import/import_excluded_questions.py --dry-run
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))

from upload_to_supabase import (  # noqa: E402
    DEFAULT_KEY_FILE,
    SupabaseREST,
    build_question_rows,
    chunks,
    now_iso,
)

DEFAULT_QUESTIONS = Path(
    r"C:/Users/HP/AppData/Local/Temp/opencode/jamb-import/questions.jsonl"
)
DEFAULT_EXCLUDED = Path(
    r"C:/Users/HP/AppData/Local/Temp/opencode/jamb-import/questions.excluded.jsonl"
)


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--questions", type=Path, default=DEFAULT_QUESTIONS)
    parser.add_argument("--excluded", type=Path, default=DEFAULT_EXCLUDED)
    parser.add_argument("--service-key-file", type=Path, default=DEFAULT_KEY_FILE)
    parser.add_argument("--batch-size", type=int, default=200)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    excluded = read_jsonl(args.excluded)
    excluded_by_id = {row["id"]: row for row in excluded}
    raw = read_jsonl(args.questions)
    selected = [row for row in raw if row.get("id") in excluded_by_id]

    missing = set(excluded_by_id) - {row.get("id") for row in selected}
    if missing:
        print(f"Warning: {len(missing)} quarantined row(s) not found in the raw source.", file=sys.stderr)

    records = []
    for record in selected:
        item = dict(record)
        passage = (item.get("passage") or "").strip()
        question = (item.get("question") or "").strip()
        if passage:
            item["question"] = f"Passage:\n{passage}\n\nQuestion:\n{question}"
        else:
            item["question"] = question
        records.append(item)

    print(f"Importing {len(records)} quarantined question(s) as published, ungraded rows.")
    if args.dry_run:
        for record in records[:10]:
            print(f"  {record['id']} · {record['subject']} {record['year']} · {excluded_by_id[record['id']]['reason']}")
        return 0

    key = args.service_key_file.read_text(encoding="utf-8").strip()
    if not key:
        print("Missing service-role key", file=sys.stderr)
        return 1
    client = SupabaseREST(key)
    reviewed_at = now_iso()
    rows = build_question_rows(records, reviewed_at)

    for batch in chunks(rows, args.batch_size):
        # Ignore rows that already exist so a later administrator correction is
        # never overwritten by re-running this importer.
        client.request(
            "POST",
            "study_questions?on_conflict=id",
            batch,
            prefer="resolution=ignore-duplicates,return=minimal",
        )
    print("Quarantined rows inserted (existing rows left unchanged).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
