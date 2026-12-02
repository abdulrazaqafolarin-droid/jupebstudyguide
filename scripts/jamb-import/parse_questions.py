#!/usr/bin/env python3
"""Parse the verified JAMB past-question text export into structured JSONL.

Source layout (committed in the repository under JAMB/By_Subject/*.txt):

    ================================================================
      Subject - N JAMB questions
    ================================================================

    ----------------------------------------------------------------
      JAMB - 2018
    ----------------------------------------------------------------
    Q1. [ID 48017] Question text possibly spanning lines
        A. option
        B. option
        C. option
        D. option
        E. option
        Answer: C - option text
        Type: obj
        Explanation:
          explanation lines
        Images: question image: images/question/x.jpg; answer image: images/answer/y.png
        [Reference passage #2]
          | passage line

The parser is intentionally tolerant: missing explanations, missing images,
four or five options, theory questions and repeated passages are all handled.
"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = REPO_ROOT / "JAMB" / "By_Subject"

SUBJECT_BY_FILE = {
    "01_Mathematics.txt": ("mathematics", "Mathematics"),
    "02_English_Language.txt": ("use_of_english", "Use of English"),
    "03_Chemistry.txt": ("chemistry", "Chemistry"),
    "04_Physics.txt": ("physics", "Physics"),
    "05_Biology.txt": ("biology", "Biology"),
    "06_Geography.txt": ("geography", "Geography"),
    "07_Literature_in_English.txt": ("literature_in_english", "Literature in English"),
    "08_Economics.txt": ("economics", "Economics"),
    "09_Commerce.txt": ("commerce", "Commerce"),
    "10_Accounts_Principles_of_Accounts.txt": ("accounts", "Principles of Accounts"),
    "11_Government.txt": ("government", "Government"),
    "12_Christian_Religious_Knowledge_CRK.txt": ("crk", "Christian Religious Knowledge"),
    "14_Agricultural_Science.txt": ("agricultural_science", "Agricultural Science"),
    "16_Islamic_Religious_Knowledge_IRK.txt": ("irk", "Islamic Religious Knowledge"),
    "17_History.txt": ("history", "History"),
    "22_Fine_Arts.txt": ("fine_arts", "Fine Arts"),
    "23_Music.txt": ("music", "Music"),
    "24_French.txt": ("french", "French"),
    "29_Yoruba.txt": ("yoruba", "Yoruba"),
    "30_Igbo.txt": ("igbo", "Igbo"),
    "31_Arabic.txt": ("arabic", "Arabic"),
    "32_Home_Economics.txt": ("home_economics", "Home Economics"),
    "33_Hausa.txt": ("hausa", "Hausa"),
    "38_Computer_Studies.txt": ("computer_studies", "Computer Studies"),
    "40_Physical_Education.txt": ("physical_education", "Physical Education"),
}

YEAR_RE = re.compile(r"^\s*JAMB\s*-\s*(\d{4})\s*$")
QUESTION_RE = re.compile(r"^Q(\d+)\.\s*\[ID\s+([^\]]+)\]\s*(.*)$")
OPTION_RE = re.compile(r"^\s{2,}([A-E])\.\s?(.*)$")
ANSWER_RE = re.compile(r"^\s+Answer:\s*([A-Ea-e])\s*(?:-\s*(.*))?$")
TYPE_RE = re.compile(r"^\s+Type:\s*(\w+)")
EXPLANATION_RE = re.compile(r"^\s+Explanation:\s*(.*)$")
IMAGES_RE = re.compile(r"^\s+Images:\s*(.*)$")
PASSAGE_RE = re.compile(r"^\s+\[Reference passage\s*#?\s*(\d+)\]\s*$")
PASSAGE_LINE_RE = re.compile(r"^\s+\|\s?(.*)$")
SEPARATOR_RE = re.compile(r"^\s*-{20,}\s*$")


@dataclass
class RawQuestion:
    source_number: str = ""
    source_id: str = ""
    year: int = 0
    text_lines: list[str] = field(default_factory=list)
    options: list[dict[str, str]] = field(default_factory=list)
    answer_letter: str = ""
    answer_text: str = ""
    category: str = "objective"
    explanation_lines: list[str] = field(default_factory=list)
    passage_number: str = ""
    passage_lines: list[str] = field(default_factory=list)
    question_images: list[str] = field(default_factory=list)
    answer_images: list[str] = field(default_factory=list)
    old_question_images: list[str] = field(default_factory=list)


def flush(question: RawQuestion | None, out: list[RawQuestion]) -> None:
    if question is not None and question.source_id:
        out.append(question)


def parse_images(value: str) -> tuple[list[str], list[str], list[str]]:
    question_images: list[str] = []
    answer_images: list[str] = []
    old_question_images: list[str] = []
    for part in value.split(";"):
        part = part.strip()
        if not part:
            continue
        label, _, path = part.partition(":")
        label = label.strip().lower()
        path = path.strip()
        if not path:
            continue
        if label == "question image":
            question_images.append(path)
        elif label == "answer image":
            answer_images.append(path)
        elif label == "old question image":
            old_question_images.append(path)
    return question_images, answer_images, old_question_images


def parse_file(path: Path) -> list[RawQuestion]:
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    questions: list[RawQuestion] = []
    current: RawQuestion | None = None
    current_year = 0
    mode = "question"  # question | options | answer | explanation | passage
    in_passage = False

    def start_question(match: re.Match[str]) -> RawQuestion:
        return RawQuestion(
            source_number=match.group(1),
            source_id=match.group(2).strip(),
            year=current_year,
            text_lines=[match.group(3).strip()] if match.group(3).strip() else [],
        )

    for raw_line in lines:
        line = raw_line.rstrip()

        year_match = YEAR_RE.match(line)
        if year_match:
            flush(current, questions)
            current = None
            mode = "question"
            in_passage = False
            current_year = int(year_match.group(1))
            continue

        question_match = QUESTION_RE.match(line)
        if question_match:
            flush(current, questions)
            current = start_question(question_match)
            mode = "question"
            in_passage = False
            continue

        if current is None:
            continue

        if SEPARATOR_RE.match(line):
            continue

        option_match = OPTION_RE.match(line)
        if option_match and mode in ("question", "options") and not in_passage:
            current.options.append(
                {"label": option_match.group(1), "text": option_match.group(2).strip()}
            )
            mode = "options"
            continue

        answer_match = ANSWER_RE.match(line)
        if answer_match:
            current.answer_letter = answer_match.group(1).upper()
            current.answer_text = (answer_match.group(2) or "").strip()
            mode = "answer"
            in_passage = False
            continue

        type_match = TYPE_RE.match(line)
        if type_match:
            kind = type_match.group(1).strip().lower()
            current.category = "theory" if kind.startswith("theory") else "objective"
            mode = "answer"
            continue

        image_match = IMAGES_RE.match(line)
        if image_match:
            q_images, a_images, old_images = parse_images(image_match.group(1))
            current.question_images.extend(q_images)
            current.answer_images.extend(a_images)
            current.old_question_images.extend(old_images)
            mode = "images"
            in_passage = False
            continue

        passage_match = PASSAGE_RE.match(line)
        if passage_match:
            current.passage_number = passage_match.group(1)
            mode = "passage"
            in_passage = True
            continue

        if in_passage:
            passage_line = PASSAGE_LINE_RE.match(line)
            if passage_line:
                current.passage_lines.append(passage_line.group(1).rstrip())
                continue
            if not line.strip():
                continue
            # A non-passage line ends the passage block.
            in_passage = False

        explanation_match = EXPLANATION_RE.match(line)
        if explanation_match:
            initial = explanation_match.group(1).strip()
            if initial:
                current.explanation_lines.append(initial)
            mode = "explanation"
            continue

        if mode == "question":
            current.text_lines.append(line.strip())
        elif mode == "explanation":
            current.explanation_lines.append(line.strip())
        # Answer/images blocks may contain trailing noise; ignore it.

    flush(current, questions)
    return questions


def clean_lines(lines: list[str]) -> str:
    text = "\n".join(lines)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def build_records() -> tuple[list[dict], dict]:
    all_records: list[dict] = []
    stats: dict = {
        "files": {},
        "duplicate_ids": {},
        "missing_answer": 0,
        "answer_not_in_options": 0,
        "missing_explanation": 0,
        "short_explanation": 0,
        "four_options": 0,
        "five_options": 0,
        "other_options": 0,
        "theory": 0,
        "with_passage": 0,
        "with_images": 0,
        "unknown_year": 0,
    }
    seen_ids: dict[str, int] = {}

    for filename, (subject_code, subject_label) in SUBJECT_BY_FILE.items():
        path = SOURCE_DIR / filename
        if not path.exists():
            stats["files"][filename] = {"error": "missing file"}
            continue
        raw_questions = parse_file(path)
        file_stats = {"subject": subject_code, "label": subject_label, "count": len(raw_questions)}

        for raw in raw_questions:
            question_text = clean_lines(raw.text_lines)
            explanation = clean_lines(raw.explanation_lines)
            passage = clean_lines(raw.passage_lines)

            record_id = f"jamb-{subject_code}-{raw.source_id}"
            if record_id in seen_ids:
                stats["duplicate_ids"][record_id] = stats["duplicate_ids"].get(record_id, 1) + 1
            seen_ids[record_id] = seen_ids.get(record_id, 0) + 1

            option_labels = [option["label"] for option in raw.options]
            if not raw.answer_letter:
                stats["missing_answer"] += 1
            elif raw.answer_letter not in option_labels:
                stats["answer_not_in_options"] += 1

            if not explanation:
                stats["missing_explanation"] += 1
            elif len(explanation) < 12:
                stats["short_explanation"] += 1

            option_count = len(raw.options)
            if option_count == 4:
                stats["four_options"] += 1
            elif option_count == 5:
                stats["five_options"] += 1
            else:
                stats["other_options"] += 1

            if raw.category == "theory":
                stats["theory"] += 1
            if passage:
                stats["with_passage"] += 1
            if raw.question_images or raw.answer_images:
                stats["with_images"] += 1
            if not raw.year:
                stats["unknown_year"] += 1

            all_records.append(
                {
                    "id": record_id,
                    "subject": subject_code,
                    "subject_label": subject_label,
                    "year": raw.year,
                    "category": raw.category,
                    "source_number": raw.source_number,
                    "source_id": raw.source_id,
                    "question": question_text,
                    "options": raw.options,
                    "answer": raw.answer_letter,
                    "answer_text": raw.answer_text,
                    "explanation": explanation,
                    "passage": passage,
                    "passage_number": raw.passage_number,
                    "question_images": raw.question_images,
                    "answer_images": raw.answer_images,
                    "old_question_images": raw.old_question_images,
                    "source_file": f"JAMB/By_Subject/{filename}",
                }
            )

        stats["files"][filename] = file_stats

    stats["total"] = len(all_records)
    stats["duplicate_id_count"] = sum(1 for count in seen_ids.values() if count > 1)
    stats["topic_counts"] = {
        code: sum(1 for record in all_records if record["subject"] == code)
        for code, _ in SUBJECT_BY_FILE.values()
    }
    return all_records, stats


def main() -> int:
    output_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO_ROOT / "private-question-sources" / "jamb-import"
    output_dir.mkdir(parents=True, exist_ok=True)

    records, stats = build_records()
    if not records:
        print("No questions parsed. Aborting.", file=sys.stderr)
        return 1

    jsonl_path = output_dir / "questions.jsonl"
    with jsonl_path.open("w", encoding="utf-8") as handle:
        for record in records:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")

    stats_path = output_dir / "questions-stats.json"
    stats_path.write_text(json.dumps(stats, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"Parsed {len(records):,} questions -> {jsonl_path}")
    for filename, file_stats in stats["files"].items():
        print(f"  {filename:48s} {file_stats.get('count', 0):6,d}")
    print(json.dumps({k: v for k, v in stats.items() if k not in ("files", "topic_counts")}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
