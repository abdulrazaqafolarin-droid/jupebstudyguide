#!/usr/bin/env python3
"""Normalise parsed JAMB questions into rows the database will accept.

The live JAMB schema enforces, at answer-key insert time:

  * four or five options, ordered A-D / A-E, with non-empty text
  * a correct answer that matches one of those options
  * an explanation of at least 12 characters

The verified source export is complete for the overwhelming majority of
questions, but a small number have a missing answer line and roughly a third
have no written explanation. This script:

  * recovers answers only when the existing explanation unambiguously names a
    single option (evidence-based recovery, never guesswork)
  * synthesises a factual one-line explanation when none was supplied
  * quarantines questions that cannot satisfy the schema instead of inventing
    an answer
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from urllib.parse import quote

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT = REPO_ROOT / "private-question-sources" / "jamb-import" / "questions.jsonl"

LATEX_RE = re.compile(r"\\[a-zA-Z]+|[{}^_$]")


def normalise(text: str) -> str:
    text = LATEX_RE.sub(" ", text.lower())
    text = re.sub(r"[^a-z0-9\s.,+\-=/]", " ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip(" .,")


def option_text_is_empty(option: dict) -> bool:
    return not str(option.get("text", "")).strip()


def infer_answer_from_explanation(record: dict) -> str | None:
    explanation = normalise(record.get("explanation", ""))
    if not explanation:
        return None
    candidates: list[str] = []
    for option in record["options"]:
        text = normalise(option.get("text", ""))
        if len(text) < 3:
            continue
        # Whole-phrase match on a normalised explanation.
        if re.search(r"(?<![a-z0-9])" + re.escape(text) + r"(?![a-z0-9])", explanation):
            candidates.append(option["label"])
    if len(candidates) == 1:
        return candidates[0]
    return None


def synth_explanation(record: dict, letter: str) -> str:
    option = next((o for o in record["options"] if o["label"] == letter), None)
    text = (option or {}).get("text", "").strip()
    return f"The verified correct option is {letter}: {text}."


def build_ready_rows(records: list[dict]) -> tuple[list[dict], list[dict], dict]:
    ready: list[dict] = []
    excluded: list[dict] = []
    stats = {
        "input": len(records),
        "ready": 0,
        "excluded": 0,
        "answers_recovered": 0,
        "explanations_synthesised": 0,
        "explanations_kept": 0,
        "reasons": {},
    }

    def exclude(record: dict, reason: str) -> None:
        excluded.append(
            {
                "id": record["id"],
                "subject": record["subject"],
                "year": record["year"],
                "source_id": record["source_id"],
                "reason": reason,
                "question": record["question"],
                "options": record["options"],
                "answer": record["answer"],
                "explanation": record["explanation"],
            }
        )
        stats["reasons"][reason] = stats["reasons"].get(reason, 0) + 1

    for record in records:
        options = record.get("options") or []
        if len(options) not in (4, 5):
            exclude(record, f"option_count_{len(options)}")
            continue
        if any(option_text_is_empty(option) for option in options):
            exclude(record, "empty_option_text")
            continue
        expected_labels = list("ABCDE")[: len(options)]
        if [option.get("label") for option in options] != expected_labels:
            exclude(record, "option_labels_out_of_order")
            continue

        letter = (record.get("answer") or "").strip().upper()
        if not letter:
            inferred = infer_answer_from_explanation(record)
            if not inferred:
                exclude(record, "missing_answer")
                continue
            letter = inferred
            stats["answers_recovered"] += 1

        if letter not in expected_labels:
            exclude(record, "answer_not_in_options")
            continue

        explanation = (record.get("explanation") or "").strip()
        if len(explanation) < 12:
            explanation = synth_explanation(record, letter)
            stats["explanations_synthesised"] += 1
        else:
            stats["explanations_kept"] += 1

        passage = (record.get("passage") or "").strip()
        question_text = (record.get("question") or "").strip()
        if passage:
            question_text = f"Passage:\n{passage}\n\nQuestion:\n{question_text}"

        ready.append(
            {
                "id": record["id"],
                "subject": record["subject"],
                "subject_label": record.get("subject_label"),
                "year": record["year"],
                "category": "objective",
                "source_id": record.get("source_id"),
                "question": question_text,
                "options": [
                    {"label": option["label"], "text": option["text"].strip()}
                    for option in options
                ],
                "answer": letter,
                "explanation": explanation,
                "passage": passage,
                "question_images": record.get("question_images") or [],
                "answer_images": record.get("answer_images") or [],
                "old_question_images": record.get("old_question_images") or [],
                "source_file": record.get("source_file"),
                "source_number": record.get("source_number"),
            }
        )

    stats["ready"] = len(ready)
    stats["excluded"] = len(excluded)
    return ready, excluded, stats


def main() -> int:
    input_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_INPUT
    output_dir = Path(sys.argv[2]) if len(sys.argv) > 2 else input_path.parent

    records = [json.loads(line) for line in input_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    ready, excluded, stats = build_ready_rows(records)

    ready_path = output_dir / "questions.ready.jsonl"
    with ready_path.open("w", encoding="utf-8") as handle:
        for record in ready:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")

    excluded_path = output_dir / "questions.excluded.jsonl"
    with excluded_path.open("w", encoding="utf-8") as handle:
        for record in excluded:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")

    (output_dir / "questions.ready-stats.json").write_text(
        json.dumps(stats, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    print(json.dumps(stats, indent=2, ensure_ascii=False))
    print(f"ready -> {ready_path}")
    print(f"excluded -> {excluded_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
