# JAMB import and indexing scripts

These are one-off operator scripts used to load the verified JAMB material into
the Supabase project. They are not part of the learner app build.

## Pipeline

1. `parse_questions.py` — parse the verified JAMB question exports into
   normalized JSONL.
2. `prepare_questions.py` — validate answer labels, recover missing keys, and
   emit `questions.ready.jsonl` plus a quarantine report. The ready file keeps
   intentional source repeats; it does not collapse them by content hash.
3. `parse_syllabus.py` — parse the 25 verified syllabus files into
   `syllabus.json` (714 topics plus per-subject overview rows).
4. `upload_to_supabase.py` — upsert subjects, syllabus versions/topics, questions
   and answer keys through PostgREST with the service-role key. Every source row
   is kept; the source-reference unique index keeps re-runs idempotent.
5. `import_excluded_questions.py` — insert the quarantined source rows as
   published, ungraded questions so administrators can correct them in the
   question manager. Existing rows are never overwritten.
6. `upload_images.py` — upload referenced question images and explanation
   diagrams, then link them by content hash. A repeated question resolves to
   every matching source row.
7. `run_backfill.py` — drive the `jamb-embed-backfill` Edge Function until the
   embedding queue is empty.

## Secrets

Do **not** put keys in this folder. The scripts read:

- `JAMB_SERVICE_KEY_FILE` (default: the approved opencode temp file)
- `SUPABASE_PAT_FILE` (management API token, for ad-hoc SQL)
- `JAMB_BACKFILL_TOKEN_FILE` (`x-backfill-token` for the internal worker)

The service-role key and management token are only used on the operator's
machine. The learner app never receives either.

## Resuming the embedding queue

The Gemini free tier allows roughly 1,000 embedding inputs per day and key.
Run this after the quota resets:

```bash
python scripts/jamb-import/run_backfill.py --action status
python scripts/jamb-import/run_backfill.py --action questions --limit 40 --max-calls 1000
```

The worker releases the claimed page when every key is rate-limited instead of
burning retries, so the same questions are picked up on the next run. Question
retrieval is hybrid: `match_study_questions_text` (Postgres full text over all
37,724 published questions) works even when no embedding quota is available.

## Notes

- Subject codes must match `src/lib/jamb-config.ts` and
  `supabase/functions/_shared/jamb-subjects.ts`.
- JAMB rows must keep `correct_answer`/`explanation` NULL; reviewed answers live
  in `study_question_answer_keys`.
- Syllabus chunks use the `jamb:<subject>` textbook subject prefix so JAMB RAG
  never mixes with JUPEB textbooks.
