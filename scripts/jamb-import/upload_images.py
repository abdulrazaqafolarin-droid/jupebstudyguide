#!/usr/bin/env python3
"""Upload referenced JAMB question/answer images and link them to questions.

The prepared JSONL references files under the verified download folder. Only
referenced files are uploaded. Question images go to the public
``question-images`` bucket; explanation diagrams go to ``answer-images`` and are
appended to the explanation as Markdown images so they never leak before an
answer is revealed.

Usage:
    python scripts/jamb-import/upload_images.py --dry-run
    python scripts/jamb-import/upload_images.py
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

PROJECT_REF = "gzyczowqqywesqhqqpdi"
SUPABASE_URL = f"https://{PROJECT_REF}.supabase.co"
DEFAULT_SERVICE_KEY = Path(
    os.environ.get("JAMB_SERVICE_KEY_FILE", r"C:/Users/HP/AppData/Local/Temp/opencode/service_role.txt")
)
DEFAULT_PAT = Path(
    os.environ.get("SUPABASE_PAT_FILE", r"C:/Users/HP/AppData/Local/Temp/opencode/sbp_token.txt")
)
DEFAULT_QUESTIONS = Path(
    os.environ.get("JAMB_QUESTIONS_FILE", r"C:/Users/HP/AppData/Local/Temp/opencode/jamb-import/questions.ready.jsonl")
)
DEFAULT_IMAGE_ROOT = Path(
    os.environ.get("JAMB_SOURCE_DIR", r"C:/Users/HP/Downloads/confirmed questions and syllabus/JAMB")
)

QUESTION_BUCKET = "question-images"
ANSWER_BUCKET = "answer-images"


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


def request_json(url: str, method: str, headers: dict[str, str], body: bytes | None, retries: int = 8):
    last_error: Exception | None = None
    for attempt in range(retries):
        request = urllib.request.Request(url, data=body, method=method, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=180) as response:
                raw = response.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")[:500]
            if error.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(min(2 ** attempt, 30))
                last_error = RuntimeError(f"{error.code}: {detail}")
                continue
            raise RuntimeError(f"{method} {url} -> {error.code}: {detail}") from error
        except Exception as error:
            last_error = error
            if attempt < retries - 1:
                time.sleep(min(2 ** attempt, 30))
                continue
            raise
    raise RuntimeError(str(last_error))


def storage_path(subject: str, relative: str, digest: str) -> str:
    suffix = Path(relative).suffix.lower() or ".bin"
    return f"jamb/{subject}/{digest}{suffix}"


def public_url(bucket: str, path: str) -> str:
    return f"{SUPABASE_URL}/storage/v1/object/public/{bucket}/{path}"


def upload_file(service_key: str, bucket: str, path: str, source: Path, dry_run: bool) -> str:
    if dry_run:
        return public_url(bucket, path)
    data = source.read_bytes()
    content_type = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
    headers = {
        "Authorization": f"Bearer {service_key}",
        "apikey": service_key,
        "Content-Type": content_type,
        "x-upsert": "true",
        "cache-control": "31536000",
    }
    request_json(f"{SUPABASE_URL}/storage/v1/object/{bucket}/{path}", "POST", headers, data)
    return public_url(bucket, path)


def run_sql(pat: str, sql: str):
    return request_json(
        f"https://api.supabase.com/v1/projects/{PROJECT_REF}/database/query",
        "POST",
        {"Authorization": f"Bearer {pat}", "Content-Type": "application/json"},
        json.dumps({"query": sql}).encode("utf-8"),
    )


def sql_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--questions", type=Path, default=DEFAULT_QUESTIONS)
    parser.add_argument("--image-root", type=Path, default=DEFAULT_IMAGE_ROOT)
    parser.add_argument("--service-key-file", type=Path, default=DEFAULT_SERVICE_KEY)
    parser.add_argument("--pat-file", type=Path, default=DEFAULT_PAT)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--concurrency", type=int, default=8)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--skip-upload", action="store_true", help="Only write DB links.")
    args = parser.parse_args()

    service_key = args.service_key_file.read_text(encoding="utf-8").strip()
    pat = args.pat_file.read_text(encoding="utf-8").strip()
    records = [json.loads(line) for line in args.questions.read_text(encoding="utf-8").splitlines() if line.strip()]

    # content_hash -> images, so duplicates resolve to the surviving database row.
    plan: dict[tuple[str, str], dict] = {}
    jobs: list[tuple[str, str, Path]] = []
    missing: list[str] = []
    for record in records:
        question_images = [value for value in (record.get("question_images") or []) if value]
        answer_images = [value for value in (record.get("answer_images") or []) if value]
        if not question_images and not answer_images:
            continue
        subject = record["subject"]
        digest = content_hash(record)
        entry = plan.setdefault((subject, digest), {"question": [], "answer": []})
        for relative in question_images:
            source = args.image_root / relative
            if not source.exists():
                missing.append(relative)
                continue
            target = storage_path(subject, relative, hashlib.sha1(relative.encode("utf-8")).hexdigest()[:16])
            if target not in entry["question"]:
                entry["question"].append(target)
                jobs.append((QUESTION_BUCKET, target, source))
        for relative in answer_images:
            source = args.image_root / relative
            if not source.exists():
                missing.append(relative)
                continue
            target = storage_path(subject, relative, hashlib.sha1(relative.encode("utf-8")).hexdigest()[:16])
            if target not in entry["answer"]:
                entry["answer"].append(target)
                jobs.append((ANSWER_BUCKET, target, source))

    if args.limit:
        jobs = jobs[: args.limit]

    print(f"{len(plan)} question rows, {len(jobs)} images to upload, {len(missing)} missing files.")
    if missing:
        print("Missing examples:", missing[:5])

    if not args.skip_upload:
        failures: list[str] = []
        done = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.concurrency) as pool:
            futures = {
                pool.submit(upload_file, service_key, bucket, path, source, args.dry_run): path
                for bucket, path, source in jobs
            }
            for future in concurrent.futures.as_completed(futures):
                path = futures[future]
                try:
                    future.result()
                    done += 1
                except Exception as error:  # keep going, report at the end
                    failures.append(f"{path}: {error}")
                if done % 100 == 0:
                    print(f"  uploaded {done}/{len(jobs)}")
        print(f"Uploaded {done}/{len(jobs)} images; {len(failures)} failed.")
        if failures:
            for failure in failures[:10]:
                print("  !", failure)
            return 1

    # Build bounded SQL updates. image_urls is a JSON array of public URLs.
    rows = []
    for (subject, digest), entry in plan.items():
        if not entry["question"] and not entry["answer"]:
            continue
        question_urls = [public_url(QUESTION_BUCKET, path) for path in entry["question"]]
        answer_urls = [public_url(ANSWER_BUCKET, path) for path in entry["answer"]]
        rows.append((subject, digest, question_urls, answer_urls))

    if args.dry_run:
        print(f"Dry run: {len(rows)} rows would be linked.")
        return 0

    batch_size = 250
    updated = 0
    for start in range(0, len(rows), batch_size):
        batch = rows[start:start + batch_size]
        values = ",".join(
            f"({sql_literal(subject)},{sql_literal(digest)},{sql_literal(json.dumps(q_urls))}::jsonb,{sql_literal(json.dumps(a_urls))}::jsonb)"
            for subject, digest, q_urls, a_urls in batch
        )
        sql = f"""
WITH incoming(subject, digest, question_urls, answer_urls) AS (VALUES {values})
UPDATE public.study_questions AS q
SET image_url = CASE WHEN jsonb_array_length(i.question_urls) > 0 THEN i.question_urls ->> 0 ELSE q.image_url END,
    image_urls = CASE WHEN jsonb_array_length(i.question_urls) > 0 THEN i.question_urls ELSE q.image_urls END,
    image_position = CASE WHEN jsonb_array_length(i.question_urls) > 0 THEN NULL ELSE q.image_position END,
    explanation_image_urls = CASE
      WHEN jsonb_array_length(i.answer_urls) > 0 THEN i.answer_urls
      ELSE q.explanation_image_urls
    END
FROM incoming AS i
WHERE q.exam_program_id = 'jamb'
  AND q.subject = i.subject
  AND q.content_hash = i.digest
  AND (
    (jsonb_array_length(i.question_urls) > 0 AND (q.image_url IS NULL OR q.image_url <> i.question_urls ->> 0))
    OR (jsonb_array_length(i.answer_urls) > 0 AND q.explanation_image_urls IS DISTINCT FROM i.answer_urls)
  );
"""
        result = run_sql(pat, sql)
        updated += len(batch)
        print(f"Linked {updated}/{len(rows)} rows")
    print("Image linking complete.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
