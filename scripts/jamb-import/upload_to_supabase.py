#!/usr/bin/env python3
"""Load the verified JAMB bank, subjects and syllabus into Supabase.

Uses the service-role key so RLS-protected answer keys can be written. Data is
upserted in bounded batches with retries; every batch is idempotent.

Usage:
    python scripts/jamb-import/upload_to_supabase.py --mode questions \
        --questions path/to/questions.ready.jsonl

    python scripts/jamb-import/upload_to_supabase.py --mode syllabus \
        --syllabus path/to/syllabus.json

    python scripts/jamb-import/upload_to_supabase.py --mode subjects

Service-role key is read from SUPABASE_SERVICE_ROLE_KEY or the file given by
--service-key-file (defaults to the approved temp file).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

PROJECT_REF = "gzyczowqqywesqhqqpdi"
SUPABASE_URL = f"https://{PROJECT_REF}.supabase.co"
DEFAULT_KEY_FILE = Path(
    os.environ.get("JAMB_SERVICE_KEY_FILE", r"C:/Users/HP/AppData/Local/Temp/opencode/service_role.txt")
)

SUBJECT_META = {
    "mathematics": ("Mathematics", "📐", "Number, algebra, geometry, calculus and statistics"),
    "use_of_english": ("Use of English", "📘", "Comprehension, lexis, structure and oral forms"),
    "chemistry": ("Chemistry", "🧪", "Matter, reactions, calculations and organic chemistry"),
    "physics": ("Physics", "⚛️", "Mechanics, electricity, waves and modern physics"),
    "biology": ("Biology", "🧬", "Cells, organisms, ecology and human biology"),
    "geography": ("Geography", "🌍", "Physical, human and regional geography"),
    "literature_in_english": ("Literature in English", "📖", "Drama, prose, poetry and literary appreciation"),
    "economics": ("Economics", "📊", "Micro, macro and development economics"),
    "commerce": ("Commerce", "🛒", "Trade, business units and commercial services"),
    "accounts": ("Principles of Accounts", "🧾", "Bookkeeping, final accounts and accounting ethics"),
    "government": ("Government", "🏛️", "Constitutional government and Nigerian politics"),
    "crk": ("Christian Religious Knowledge", "✝️", "Biblical themes, history and Christian living"),
    "agricultural_science": ("Agricultural Science", "🌾", "Crops, livestock, soil and farm management"),
    "irk": ("Islamic Religious Knowledge", "☪️", "Qur'an, Hadith, Fiqh and Islamic history"),
    "history": ("History", "🏺", "Nigerian, West African and world history"),
    "fine_arts": ("Fine Arts", "🎨", "Art history, design, crafts and appreciation"),
    "music": ("Music", "🎵", "Rudiments, harmony, African and Western music"),
    "french": ("French", "🇫🇷", "Comprehension, structure, sounds and civilisation"),
    "yoruba": ("Yoruba", "🪶", "Language, literature and Yoruba culture"),
    "igbo": ("Igbo", "🥁", "Language, literature and Igbo culture"),
    "arabic": ("Arabic", "📜", "Comprehension, grammar, composition and literature"),
    "home_economics": ("Home Economics", "🏠", "Foods, nutrition, clothing and family living"),
    "hausa": ("Hausa", "🧵", "Language, literature and Hausa culture"),
    "computer_studies": ("Computer Studies", "💻", "Computing systems, applications and ICT"),
    "physical_education": ("Physical Education", "🏃", "Anatomy, fitness, sports and health education"),
}

SUBJECT_ORDER = list(SUBJECT_META.keys())


class SupabaseREST:
    def __init__(self, key: str):
        self.key = key
        self.base = f"{SUPABASE_URL}/rest/v1"

    def request(self, method: str, path: str, payload=None, prefer: str | None = None, retries: int = 12):
        url = f"{self.base}/{path}"
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        headers = {
            "apikey": self.key,
            "Authorization": f"Bearer {self.key}",
            "Content-Type": "application/json",
        }
        if prefer:
            headers["Prefer"] = prefer
        last_error: Exception | None = None
        for attempt in range(retries):
            request = urllib.request.Request(url, data=body, method=method, headers=headers)
            try:
                with urllib.request.urlopen(request, timeout=120) as response:
                    raw = response.read()
                    if not raw:
                        return None
                    return json.loads(raw)
            except urllib.error.HTTPError as error:
                detail = error.read().decode("utf-8", errors="replace")[:800]
                if error.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                    time.sleep(min(2 ** attempt, 30))
                    last_error = RuntimeError(f"{error.code}: {detail}")
                    continue
                raise RuntimeError(f"{method} {path} -> {error.code}: {detail}") from error
            except Exception as error:  # network timeout or DNS hiccup
                last_error = error
                if attempt < retries - 1:
                    time.sleep(min(2 ** attempt, 30))
                    continue
                raise
        raise RuntimeError(str(last_error))

    def upsert(self, table: str, rows: list[dict], conflict: str, returning: bool = False):
        if not rows:
            return []
        prefer = "resolution=merge-duplicates,return=representation" if returning else "resolution=merge-duplicates,return=minimal"
        return self.request("POST", f"{table}?on_conflict={conflict}", rows, prefer=prefer)

    def select(self, table: str, query: str):
        return self.request("GET", f"{table}?{query}")


def chunks(items: list[dict], size: int):
    for start in range(0, len(items), size):
        yield items[start:start + size]


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def content_hash(record: dict) -> str:
    material = "\n".join(
        [
            str(record.get("year", "")),
            str(record.get("subject", "")),
            str(record.get("question", "")),
            json.dumps(record.get("options"), sort_keys=True, ensure_ascii=False),
        ]
    )
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def build_question_rows(records: list[dict], reviewed_at: str) -> list[dict]:
    rows = []
    for record in records:
        try:
            sort_order = int(str(record.get("source_number") or "0").strip())
        except ValueError:
            sort_order = 0
        source_file = record.get("source_file") or "JAMB/By_Subject"
        source_id = record.get("source_id") or record["id"]
        source_ref = f"{source_file}#ID {source_id}"
        rows.append(
            {
                "id": record["id"],
                "subject": record["subject"],
                "year": record["year"],
                "category": "objective",
                "question": record["question"],
                "options": record["options"],
                "difficulty": None,
                "sort_order": sort_order,
                "hidden": False,
                "image_position": "text-only",
                "image_urls": [],
                "exam_program_id": "jamb",
                "source_ref": source_ref,
                "source_document": source_file,
                "source_question_number": f"Q{record.get('source_number')}" if record.get("source_number") else None,
                "content_hash": content_hash(record),
                "review_status": "published",
                "reviewed_at": reviewed_at,
            }
        )
    return rows


def build_answer_key_rows(records: list[dict], reviewed_at: str) -> list[dict]:
    rows = []
    for record in records:
        source_file = record.get("source_file") or "JAMB/By_Subject"
        source_id = record.get("source_id") or record["id"]
        source_ref = f"{source_file}#ID {source_id}"
        rows.append(
            {
                "question_id": record["id"],
                "correct_answer": record["answer"],
                "explanation": record["explanation"],
                "review_status": "approved",
                "source_ref": source_ref,
                "reviewed_at": reviewed_at,
                "confidence_level": "high",
                "confidence_note": "Verified in the confirmed JAMB source export.",
                "evidence_reference": source_ref,
                "draft_version": 1,
            }
        )
    return rows


def upload_questions(
    client: SupabaseREST,
    path: Path,
    batch_size: int,
    limit: int | None,
    skip_keys: bool,
    start: int = 0,
):
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    if start:
        records = records[start:]
        print(f"Resuming at prepared record {start:,}.")
    if limit:
        records = records[:limit]

    # The live table has a unique (exam_program_id, subject, content_hash)
    # constraint. The verified export repeats a small number of questions
    # across years; keep the first occurrence so the load is deterministic.
    seen: set[tuple[str, str]] = set()
    deduped: list[dict] = []
    duplicates = 0
    for record in records:
        key = (record["subject"], content_hash(record))
        if key in seen:
            duplicates += 1
            continue
        seen.add(key)
        deduped.append(record)
    records = deduped
    if duplicates:
        print(f"Skipped {duplicates} duplicate question(s) already represented by identical content.")

    reviewed_at = now_iso()
    total = len(records)
    print(f"Uploading {total:,} questions in batches of {batch_size}")

    for index, batch in enumerate(chunks(records, batch_size), start=1):
        client.upsert("study_questions", build_question_rows(batch, reviewed_at), "id")
        if not skip_keys:
            client.upsert("study_question_answer_keys", build_answer_key_rows(batch, reviewed_at), "question_id")
        done = min(index * batch_size, total)
        print(f"  questions {done:,}/{total:,}", flush=True)

    print("Questions and answer keys uploaded.")


def upload_subjects(client: SupabaseREST):
    rows = []
    for order, code in enumerate(SUBJECT_ORDER, start=1):
        label, icon, description = SUBJECT_META[code]
        rows.append(
            {
                "exam_program_id": "jamb",
                "subject_code": code,
                "display_name": label,
                "is_compulsory": code == "use_of_english",
                "is_available": True,
                "sort_order": order,
                "metadata": {"label": label, "icon": icon, "description": description},
            }
        )
    client.upsert("exam_program_subjects", rows, "exam_program_id,subject_code")
    print(f"Upserted {len(rows)} JAMB subjects.")


def upload_syllabus(client: SupabaseREST, path: Path):
    subjects = json.loads(path.read_text(encoding="utf-8"))
    reviewed_at = now_iso()
    version_payload = [{
        "exam_program_id": "jamb",
        "exam_year": 2027,
        "version": "2027.1",
        "source_title": "JAMB UTME 2027 Syllabus (verified export)",
        "source_document_path": "JAMB syllabus text export",
        "status": "published",
        "verified_at": reviewed_at,
        "published_at": reviewed_at,
    }]
    version = client.upsert(
        "exam_syllabus_versions",
        version_payload,
        "exam_program_id,exam_year,version",
        returning=True,
    )[0]
    version_id = version["id"]
    print(f"Syllabus version {version_id} ready.")

    # Remove previous topics for this version so re-runs are deterministic.
    client.request("DELETE", f"exam_syllabus_topics?syllabus_version_id=eq.{version_id}")

    section_rows = []
    topic_rows = []
    for subject in subjects:
        code = subject["subject_code"]
        section_rows.append(
            {
                "syllabus_version_id": version_id,
                "subject_code": code,
                "topic_code": f"{code}-overview",
                "title": "General objectives",
                "description": None,
                "objectives": subject.get("general_objectives", []),
                "sort_order": 0,
                "status": "published",
                "source_ref": f"{subject['source_file']}#general-objectives",
            }
        )
        for section_index, section in enumerate(subject["sections"], start=1):
            section_code = f"{code}-section-{section_index}"
            section_rows.append(
                {
                    "syllabus_version_id": version_id,
                    "subject_code": code,
                    "topic_code": section_code,
                    "title": section["title"],
                    "description": None,
                    "objectives": [],
                    "sort_order": section_index * 1000,
                    "status": "published",
                    "source_ref": f"{subject['source_file']}#section-{section_index}",
                }
            )

    inserted_sections = client.upsert(
        "exam_syllabus_topics",
        section_rows,
        "syllabus_version_id,subject_code,topic_code",
        returning=True,
    )
    section_ids = {(row["subject_code"], row["topic_code"]): row["id"] for row in inserted_sections}
    print(f"Inserted {len(inserted_sections)} section rows.")

    for subject in subjects:
        code = subject["subject_code"]
        for section_index, section in enumerate(subject["sections"], start=1):
            parent_id = section_ids[(code, f"{code}-section-{section_index}")]
            for topic_index, topic in enumerate(section["topics"], start=1):
                topic_rows.append(
                    {
                        "syllabus_version_id": version_id,
                        "subject_code": code,
                        "topic_code": f"{code}-t-{section_index}-{topic_index}",
                        "title": topic["title"],
                        "description": topic["content"] or None,
                        "objectives": topic["objectives"],
                        "parent_topic_id": parent_id,
                        "sort_order": section_index * 1000 + topic_index,
                        "status": "published",
                        "source_ref": topic["source_ref"],
                    }
                )

    for index, batch in enumerate(chunks(topic_rows, 200), start=1):
        client.upsert("exam_syllabus_topics", batch, "syllabus_version_id,subject_code,topic_code")
        print(f"  syllabus topics {min(index * 200, len(topic_rows)):,}/{len(topic_rows):,}", flush=True)

    print(f"Uploaded {len(topic_rows)} topics across {len(subjects)} subjects.")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", required=True, choices=["questions", "subjects", "syllabus", "all"])
    parser.add_argument("--questions", type=Path)
    parser.add_argument("--syllabus", type=Path)
    parser.add_argument("--service-key-file", type=Path, default=DEFAULT_KEY_FILE)
    parser.add_argument("--batch-size", type=int, default=200)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--skip-keys", action="store_true")
    args = parser.parse_args()

    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not key:
        key = args.service_key_file.read_text(encoding="utf-8").strip()
    if not key:
        print("Missing service-role key", file=sys.stderr)
        return 1

    client = SupabaseREST(key)

    if args.mode in ("questions", "all"):
        if not args.questions:
            print("--questions is required", file=sys.stderr)
            return 1
        upload_questions(client, args.questions, args.batch_size, args.limit, args.skip_keys, args.start)
    if args.mode in ("subjects", "all"):
        upload_subjects(client)
    if args.mode in ("syllabus", "all"):
        if not args.syllabus:
            print("--syllabus is required", file=sys.stderr)
            return 1
        upload_syllabus(client, args.syllabus)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
