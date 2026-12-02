#!/usr/bin/env python3
"""Drive the internal JAMB embedding backfill worker to completion.

Requires the BACKFILL_TOKEN function secret (stored in the approved temp file by
the operator). Never commit the token.

Usage:
    python scripts/jamb-import/run_backfill.py --action syllabus
    python scripts/jamb-import/run_backfill.py --action questions --max-calls 2000
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

PROJECT_REF = "gzyczowqqywesqhqqpdi"
FUNCTION_URL = f"https://{PROJECT_REF}.supabase.co/functions/v1/jamb-embed-backfill"
DEFAULT_TOKEN_FILE = Path(
    os.environ.get("JAMB_BACKFILL_TOKEN_FILE", r"C:/Users/HP/AppData/Local/Temp/opencode/backfill_token.txt")
)


def call(token: str, payload: dict, retries: int = 10) -> dict:
    body = json.dumps(payload).encode("utf-8")
    headers = {"x-backfill-token": token, "Content-Type": "application/json"}
    last_error: Exception | None = None
    for attempt in range(retries):
        request = urllib.request.Request(FUNCTION_URL, data=body, method="POST", headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=240) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")[:400]
            if error.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(min(2 ** attempt, 30))
                last_error = RuntimeError(f"{error.code}: {detail}")
                continue
            raise RuntimeError(f"HTTP {error.code}: {detail}") from error
        except Exception as error:
            last_error = error
            if attempt < retries - 1:
                time.sleep(min(2 ** attempt, 30))
                continue
            raise
    raise RuntimeError(str(last_error))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--action", choices=["questions", "syllabus", "status"], default="status")
    parser.add_argument("--limit", type=int, default=40)
    parser.add_argument("--max-calls", type=int, default=5000)
    parser.add_argument("--token-file", type=Path, default=DEFAULT_TOKEN_FILE)
    args = parser.parse_args()

    token = args.token_file.read_text(encoding="utf-8").strip()
    calls = 0
    while calls < args.max_calls:
        calls += 1
        try:
            if args.action == "syllabus":
                result = call(token, {"action": "syllabus-embed", "limit": args.limit})
            elif args.action == "questions":
                result = call(token, {"action": "questions", "limit": min(args.limit, 200)})
            else:
                print(json.dumps(call(token, {"action": "status"}), ensure_ascii=False))
                break
        except Exception as error:
            # Local DNS/network outages should pause the backfill, not end it.
            print(f"retry after error: {error}", flush=True)
            time.sleep(20)
            continue

        print(json.dumps(result, ensure_ascii=False), flush=True)
        if args.action == "syllabus":
            if not result.get("embedded") or result.get("remaining", 0) == 0:
                break
        elif args.action == "questions":
            if result.get("quota_exhausted"):
                print("embedding quota exhausted; stopping so the provider quota can reset", flush=True)
                break
            if not result.get("claimed") or (result.get("indexed", 0) == 0 and result.get("failed", 0) == 0):
                break
    return 0


if __name__ == "__main__":
    sys.exit(main())
