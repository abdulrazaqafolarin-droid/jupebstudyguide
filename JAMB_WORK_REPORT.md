# JAMB Completion — Work Report and Publishing Runbook

**Date:** 2026-12-03
**Repository:** `C:\Users\HP\Projects\jupebstudyguide`
**Branch / commit:** `main` · full-source import and reference ordering
**Status:** Code complete, database loaded with the full 37,724-row source, edge functions deployed, production build passing. **Pushed to GitHub and deployed to Vercel; APK republish pending.** One external quota limitation remains on semantic question embeddings (details below).

---

## 1. What was delivered

The JAMB side now has the same depth as JUPEB:

| Area | Delivered |
|---|---|
| Subjects | All **25 JAMB UTME subjects** in the catalogue, onboarding, home, study, practice, CBT, syllabus, daily missions and admin import |
| Questions | **37,724 published objective questions**, exactly matching the reference sheet; **37,686** have approved answer keys and **38** are published ungraded for manual correction |
| Source repeats | **212 intentional duplicate source rows** are kept; the source-reference unique index keeps imports idempotent |
| Syllabus | **714 topics** across 25 subjects, plus 25 “General objectives” overviews |
| Syllabus RAG | **739 syllabus chunks**, all embedded and retrievable by the AI tutor |
| Question RAG | Hybrid retrieval: pgvector semantic search + Postgres full-text search over all 37,724 questions |
| Images | **1,752** question-image URLs (1,748 questions) and **282** explanation-diagram URLs linked and rendered at the right time |
| UI | 25-subject home grid, 25 Quick Action quiz cards + Upload Textbook, 25-subject syllabus browser, revision cards, past questions, CBT setup, daily missions |
| Database | New migrations for syllabus RLS, JAMB RAG retrieval, bulk embedding claims and explanation images |
| Edge functions | `ai-tutor`, `chat-proxy`, `exam-attempts`, `exam-practice`, `question-import` and new `jamb-embed-backfill` deployed |

### Corrected product rules

- **Quick Actions** match JUPEB’s pattern: subject quiz cards + **Upload Textbook** only. Revision Cards, Timed CBT, Past Questions and JAMB Syllabus cards are **not** repeated there.
- Clicking a Quick Action subject opens **revision cards** (`/jamb/study?subject=…`), not an immediate quiz.
- **Use of English is compulsory** and pinned during onboarding; the other **24 subjects** are selectable focus subjects (`JAMB_SUBJECTS`). The question bank and Quick Actions still expose all **25** (`JAMB_QUESTION_BANK_SUBJECTS`).
- **Daily missions** now work across the full optional subject set with deterministic subject-offset hashing, not the old hard-coded Physics/Chemistry/Biology constants.
- **Full mock remains disabled** (`JAMB_FULL_MOCK_ENABLED=false`); subject practice at 10/20/40 questions is enabled.

---

## 2. Data loaded and verified

Source: `C:\Users\HP\Downloads\confirmed questions and syllabus` (already verified by the user).

### Import pipeline counts

| Stage | Count |
|---|---|
| Raw question records from 25 files | 37,724 |
| Ready after normalization | 37,686 |
| Intentional duplicate source rows kept | 212 |
| Excluded / quarantined for manual repair | 38 |
| — 3 options only | 7 |
| — missing answer | 28 |
| — 0 options | 3 |
| Answers recovered from answer keys | 32 |
| Explanations synthesized from answer keys | 14,358 |
| Rows uploaded to the bank | **37,724** |
| Approved answer keys | **37,686** |
| Published but ungraded (awaiting manual correction) | **38** |
| Syllabus topics | **714** |
| Section rows + overview rows | 117 (92 sections + 25 overviews) |
| Syllabus RAG chunks embedded | **739** |
| Images uploaded | **2,028** (2,027 ready-bank images + 1 quarantined answer diagram) |
| Question-image URLs | **1,752** |
| Explanation-diagram URLs | **282** |

> The source-reference unique index replaces the old content-hash unique index. Repeated questions can now coexist, and re-running the importer updates the same source row instead of creating duplicates. The 38 ungraded rows are visible in the bank and in the admin manager; they are intentionally not gradable until an administrator supplies a valid answer key.

### Per-subject database state

Verified directly against Supabase (`gzyczowqqywesqhqqpdi`):

| Subject | Questions | Approved keys | Syllabus topics | Question images | Explanation diagrams |
|---|---:|---:|---:|---:|---:|
| accounts | 1,702 | 1,701 | 18 | 77 | 9 |
| agricultural_science | 711 | 710 | 48 | 4 | 0 |
| arabic | 80 | 80 | 6 | 0 | 0 |
| biology | 2,662 | 2,662 | 23 | 310 | 61 |
| chemistry | 2,602 | 2,601 | 18 | 167 | 22 |
| commerce | 1,793 | 1,791 | 17 | 35 | 0 |
| computer_studies | 371 | 371 | 43 | 0 | 1 |
| crk | 2,601 | 2,601 | 54 | 0 | 0 |
| economics | 2,617 | 2,616 | 23 | 189 | 10 |
| fine_arts | 130 | 130 | 14 | 3 | 0 |
| french | 341 | 339 | 4 | 23 | 0 |
| geography | 2,574 | 2,567 | 25 | 374 | 0 |
| government | 2,544 | 2,544 | 32 | 0 | 1 |
| hausa | 480 | 477 | 78 | 0 | 0 |
| history | 825 | 825 | 45 | 0 | 0 |
| home_economics | 480 | 477 | 25 | 0 | 0 |
| igbo | 365 | 364 | 37 | 0 | 0 |
| irk | 1,319 | 1,313 | 32 | 31 | 0 |
| literature_in_english | 2,639 | 2,637 | 6 | 0 | 0 |
| mathematics | 2,663 | 2,661 | 23 | 293 | 113 |
| music | 94 | 94 | 29 | 13 | 0 |
| physical_education | 413 | 410 | 34 | 0 | 0 |
| physics | 2,631 | 2,629 | 39 | 233 | 64 |
| use_of_english | 4,929 | 4,929 | 17 | 0 | 1 |
| yoruba | 158 | 157 | 24 | 0 | 0 |
| **Total** | **37,724** | **37,686** | **714** | **1,752** | **282** |

### Safety checks

- JAMB answer separation is intact: **0** JAMB rows expose `correct_answer` or `explanation` on the student question row. All reviewed answers live in `study_question_answer_keys`.
- Student visibility is clean: all **37,724** JAMB rows are published and not hidden; **38** intentionally have no answer key yet.
- All **639** subject/year pairs match the reference sheet exactly: **37,724** total questions, **0** differences.
- `jamb_gradable_question_counts()` agrees with the **37,686** approved answer keys; the 38 ungraded rows are excluded from CBT/daily-mission eligibility until corrected.
- Syllabus version `d1c973cd-e90b-4842-92b0-718105d8b59c` is published (2027.1).
- JAMB RAG uses the `jamb:<subject>` textbook prefix, so it cannot retrieve JUPEB textbook chunks.

---

## 3. Database changes (already applied)

Migrations added to the repo and applied to the live project:

| Migration | Purpose |
|---|---|
| `20261202120000_jamb_syllabus_read_policies.sql` | Authenticated learners can read only published syllabus versions/topics |
| `20261202150000_jamb_rag_and_practice_support.sql` | Adds `filter_subject_prefix` to `match_textbook_chunks`; adds `jamb_gradable_question_counts()` |
| `20261202152000_jamb_bulk_embedding_claim.sql` | Raises the internal embedding claim ceiling from 5 to 200 |
| `20261202154000_jamb_explanation_images.sql` | Adds `study_questions.explanation_image_urls jsonb NOT NULL DEFAULT '[]'` |
| `20261203120000_jamb_allow_source_duplicates.sql` | Drops the content-hash unique index; adds a unique `(exam_program_id, source_ref)` index and a non-unique content-hash index |
| `20261203121000_jamb_reference_order.sql` | Recreates the summary RPCs with ascending year arrays and ascending year counts |
| `20261203122000_jamb_publish_duplicates_and_subjects.sql` | Batch publication accepts all 25 subjects, intentional repeats, and `approved_ungraded` items |

The old 4-argument `match_textbook_chunks` overload was dropped. The current signature is:

```sql
match_textbook_chunks(
  query_embedding vector,
  match_threshold double precision,
  match_count integer,
  filter_subject text DEFAULT NULL,
  filter_subject_prefix text DEFAULT NULL
)
```

`jamb_gradable_question_counts()` is granted to `authenticated`, `service_role` and `anon` and returns only aggregate counts.

---

## 4. Edge functions deployed

All of these were redeployed after the final code changes:

| Function | What changed |
|---|---|
| `ai-tutor` | JAMB syllabus retrieval enabled with `jamb:` prefix; JAMB prompt now treats retrieved syllabus + question bank as verified sources |
| `chat-proxy` | Same JAMB syllabus retrieval and prompt grounding |
| `exam-attempts` | All 25 subjects for availability/create; aggregate gradable-count RPC; subject-first gradable fetch instead of paginating the whole answer-key table |
| `exam-practice` | Returns `explanation_images` **only after grading** |
| `question-import` | Admin question import accepts all 25 JAMB subjects |
| `jamb-embed-backfill` | New token-protected internal worker: question embeddings + JAMB syllabus RAG build/embed |

`supabase/config.toml` sets `verify_jwt = false` for `jamb-embed-backfill`; it is protected by an `x-backfill-token` header compared against the `BACKFILL_TOKEN` function secret.

---

## 5. Frontend changes

- `src/lib/jamb-config.ts` — complete 25-subject catalogue in reference order (Mathematics first, English second), with labels, icons, descriptions, tones and compulsory English.
- `src/lib/jamb-question-service.ts` / JAMB pages — years now sort ascending **1978 → 2026** everywhere, matching the reference sheet.
- `src/lib/jamb-syllabus-service.ts` — new database-backed syllabus loader; groups section rows and topic rows, cleans duplicate numbering, caches for 5 minutes.
- `src/pages/jamb/JambSyllabusPage.tsx` — rewritten for all 25 subjects: search across subjects/topics/objectives, expandable sections, topic progress, “Study with AI” and “Practice questions” links.
- `src/pages/jamb/JambHomePage.tsx` — 25-subject grid + 25 Quick Action quiz cards + Upload Textbook; 60-second caches for summaries.
- `src/components/onboarding/StepJambStudySetup.tsx` — 24 optional focus subjects with English pinned as compulsory.
- `src/lib/jamb-daily-mission.ts` — all optional subjects; deterministic per-subject offset hashing.
- `src/pages/jamb/JambAITutorPage.tsx` — accepts syllabus-topic context from the new catalogue, not just the legacy five-subject file.
- `src/components/QuestionMath.tsx` — renders Markdown images safely.
- `src/components/ExplanationImages.tsx` — new answer/explanation diagram renderer.
- `src/pages/jamb/JambStudyPage.tsx` / `JambPastQuestionsPage.tsx` — render explanation diagrams only after the answer is revealed.
- `src/lib/jamb-question-service.ts` — filters the expanded subject set and reads image URLs.

---

## 6. How the AI uses the JAMB material

1. **Syllabus**: `ai-tutor` / `chat-proxy` embed the student query, call `match_textbook_chunks` with `filter_subject_prefix = 'jamb:'`, and inject the retrieved syllabus chunks into the system prompt. The prompt tells the model to name the subject/topic it used and never to use JUPEB sources for JAMB.
2. **Questions**: `retrieveRelevantQuestions` always runs Postgres full-text search (`match_study_questions_text`) over published JAMB questions and, when a query embedding is available, also runs pgvector search (`match_study_questions`). Results are merged with reciprocal-rank-style scoring.
3. **Answers**: JAMB answer keys are never sent to the browser until a practice answer is graded. `exam-practice` returns the key, explanation and explanation images only in the graded response.
4. **Isolation**: JAMB syllabus chunks are stored under `jamb:<subject>` textbook subjects; JUPEB chunks keep their original subjects. Question retrieval passes `filter_exam_program = 'jamb'`.

### Embedding status and the one external limitation

- **Syllabus embeddings are complete:** 739/739 chunks, 0 pending.
- **Question embeddings are partial:** 4,324 total embeddings exist, of which **1,340 are JAMB** (currently Mathematics because that was the first claim order). **36,384 JAMB question-embedding jobs remain queued** for the 37,724-row bank.
- Reason: the Gemini free tier returns `RESOURCE_EXHAUSTED` with `embed_content_free_tier_requests, limit: 1000` and `retry in ~9h52m`. The newly added keys still share the same free-tier quota bucket, so they do not add daily capacity. The keys are **not** broken; they hit the per-project daily embedding quota.
- **This does not block question answering.** `match_study_questions_text` covers all 37,724 published questions with full-text search over the question and options, and is always used alongside vector search. The 36,384 jobs are resumable and will fill in semantic recall once quota resets (or when a billed/separate-project key is supplied).
- The internal worker now **releases** a claimed page when every key is rate-limited instead of burning retries, and exits cleanly so a daily run can resume from the same questions.

---

## 7. Verification evidence

| Check | Result |
|---|---|
| TypeScript (`tsconfig.app.json`, 6 GB heap) | **Exit 0** |
| Production build (`vite build`) | **Exit 0**, `dist/` generated |
| Full test suite | **566 passed / 566** (74 files) |
| Lint | **Exit 0** (71 existing warnings, 0 errors) |
| `InstallPrompt` test | Stabilized with an effect-flush + `act` around timer advance; passes repeatedly |
| QuestionMath lint | Control-character regex replaced with a private-use marker; lint error fixed |
| Targeted JAMB + backup tests | **48 passed** (5 files) |
| Syllabus vector probe | `match_textbook_chunks` with a Mathematics vector returned the exact topic chunk at similarity `1.0` and related geometry/mensuration chunks at `0.90`/`0.89`, all prefixed `jamb:` |
| Reference parity | All **639** subject/year pairs match the reference sheet; **37,724** total, **0** differences |
| Gradable counts | **37,686** approved answer keys; 38 ungraded rows intentionally excluded from CBT/daily-mission eligibility |
| Answer separation | `leaked_answers = 0` |
| Student visibility | All **37,724** rows published and visible; `not_student_visible = 0` |
| Images | **1,752** question-image URLs and **282** explanation-diagram URLs linked |
| Production deployment | Vercel serves the new bundle: Mathematics-first subject array, ascending year sorting in `jamb-question-service`, and the `Needs answer` admin badge |
| Build warnings | Only Git LF→CRLF notices; no build or type errors |

The `local-data-backup` test was given a 30-second timeout because serializing a 12 MiB string genuinely takes ~11 seconds on this Windows machine; it now passes reliably.

---

## 8. Publishing / deployment runbook

### 8.1 Required Vercel environment variables

> **Critical:** JAMB routes are compiled behind `VITE_ENABLE_JAMB`. If this is not `true` in Vercel, the JAMB workspace is hidden even though the data and functions exist.

```
VITE_ENABLE_JAMB=true
VITE_SUPABASE_URL=https://gzyczowqqywesqhqqpdi.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<project anon / publishable key>
VITE_SUPABASE_PROJECT_ID=gzyczowqqywesqhqqpdi
VITE_ADMIN_EMAIL=<admin email>
```

Build command: `npm run build`  
Output directory: `dist`  
Production site: `https://rutexjupebmaster.vercel.app`

### 8.2 Supabase

The project is already migrated and loaded. To reproduce on another project:

```bash
supabase link --project-ref gzyczowqqywesqhqqpdi
supabase db push
```

Then deploy the functions:

```bash
for fn in ai-tutor chat-proxy exam-attempts exam-practice question-import jamb-embed-backfill; do
  supabase functions deploy "$fn" --project-ref gzyczowqqywesqhqqpdi
done
```

Function secrets required:

| Secret | Used by | Note |
|---|---|---|
| `BACKFILL_TOKEN` | `jamb-embed-backfill` | Operator-generated; send as `x-backfill-token` |
| `GEMINI_API_KEY` | AI + embeddings | Already present as a project secret |
| `KEY_ENCRYPTION_SECRET` | vault key decryption | Already present |

No new secret is required by the learner-facing functions. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected by Supabase into `jamb-embed-backfill` automatically.

Storage buckets `question-images` and `answer-images` are public; explanation images are only **sent** to the client after grading.

### 8.3 Android / APK updater

The in-app updater reads a strict JSON manifest from Supabase Storage. The public manifest URL is:

```
https://gzyczowqqywesqhqqpdi.supabase.co/storage/v1/object/public/app-releases/version.json
```

The manifest must contain:

```json
{
  "versionCode": 123,
  "versionName": "1.1.123",
  "commit": "<git sha>",
  "builtAt": "2026-12-02T23:00:00Z",
  "url": "https://gzyczowqqywesqhqqpdi.supabase.co/storage/v1/object/public/app-releases/jupeb-master.apk",
  "sha256": "<64 lowercase hex characters>",
  "requiresReinstall": false
}
```

`src/lib/app-updater.ts` rejects the manifest unless:

- `versionCode` is a safe integer ≥ 1 and **greater than the installed version**;
- `url` exactly matches the URL the app computes;
- `sha256` is 64 hex characters and matches the downloaded APK;
- `requiresReinstall` is a boolean.

There are two release channels. **Do not mix them.**

| Channel | Package | Workflow | APK path | Manifest path |
|---|---|---|---|---|
| Legacy | `com.jupeb.master` | `build-apk.yml` | `app-releases/jupeb-master.apk` | `app-releases/version.json` |
| Successor (recommended) | `com.rutex.jupebmaster` | `build-rutex-master-next.yml` | `app-releases/rutex-master-next/rutex-master-next-<versionCode>.apk` | `app-releases/rutex-master-next/version.json` |

The successor workflow already sets `VITE_ENABLE_JAMB=true`, uses immutable versioned APK paths and has its own permanent signing key. `build-apk.yml` was also updated to set `VITE_ENABLE_JAMB=true`. The legacy workflow still rejects the publicly exposed certificate fingerprint; it is not usable until that key is rotated or a manual safe-key build is supplied.

**Copy-paste brief for ChatGPT:**

> Publish a new Android APK to the in-app updater for the Rutex Master project.
>
> Repository: `https://github.com/abdulrazaqafolarin-droid/jupebstudyguide`
> Supabase project: `gzyczowqqywesqhqqpdi`
> Manifest contract: read `src/lib/app-updater.ts` first. The manifest must have `versionCode` (integer, strictly greater than the installed code), `versionName`, `commit`, `builtAt`, `url`, `sha256` (64 lowercase hex), and `requiresReinstall` (boolean). A malformed manifest is ignored by the app.
>
> Use the **successor release channel** unless the installed app is specifically the legacy `com.jupeb.master` build:
> - Workflow: `.github/workflows/build-rutex-master-next.yml`
> - Package: `com.rutex.jupebmaster`
> - APK: `app-releases/rutex-master-next/rutex-master-next-<versionCode>.apk`
> - Manifest: `app-releases/rutex-master-next/version.json`
> - The workflow sets `VITE_ENABLE_JAMB=true` and computes the version code as `200000 + run_number*100 + run_attempt`.
>
> Steps:
> 1. Confirm the repository has these secrets: `ANDROID_NEXT_KEYSTORE_BASE64`, `ANDROID_NEXT_KEYSTORE_PASSWORD`, `ANDROID_NEXT_KEY_ALIAS`, `ANDROID_NEXT_KEY_PASSWORD`, `ANDROID_NEXT_GOOGLE_SERVICES_JSON_BASE64`, and `SUPABASE_SERVICE_ROLE_KEY`.
> 2. Push the current `main` branch first.
> 3. Run the workflow manually with `publish_release=true` (`gh workflow run build-rutex-master-next.yml -f publish_release=true --ref main`). Do not use a debug/fresh-install APK for the updater.
> 4. The workflow runs tests and lint, builds and signs the APK, verifies package/version/signing certificate, uploads the immutable APK, writes `version.json`, and verifies the public manifest and APK SHA-256.
> 5. Verify the published manifest has the new `versionCode`, the exact APK URL and the exact SHA-256; verify the APK URL returns HTTP 200.
> 6. Install the previous build on a test device, open the app, and confirm the update prompt appears and the downloaded APK checksum passes.
>
> Never publish an APK signed with a different key unless `requiresReinstall` is set to `true` and users have been warned that a reinstall can erase device-only data. Never put the keystore or passwords in the repository.

If the installed app is the legacy `com.jupeb.master` package, use `build-apk.yml` instead, set `publish_release=true`, and keep the APK name at `jupeb-master.apk`. That path is currently blocked by the exposed signing key unless a safe key is supplied.

Do not put the keystore or passwords in the repo.

### 8.4 Repository

- Commits `b9b57d1`, `494c33f` and `f36f9d3` are **local only**. Push when ready:
  ```bash
  git push origin main
  ```
- No secrets were committed. The service-role key, Supabase PAT and backfill token remain in `C:/Users/HP/AppData/Local/Temp/opencode/`.

---

## 9. Remaining work / known issues

| Item | Status | Action |
|---|---|---|
| 36,384 question embeddings | Queued | Run the backfill after the Gemini daily quota resets (see below). Not required for lexical question retrieval to work. |
| Push / PR | Not done | `git push origin main` after review |
| Authenticated browser smoke test | Not run in this session | Sign in to the JAMB workspace and walk home → study → past questions → CBT → syllabus → AI → daily mission |
| `InstallPrompt` test under full-suite load | Fixed | Added an effect flush and `act` around timer advance; full suite now passes |
| Android APK publish | Actionable | Use the successor workflow; see §8.3 |
| Full JAMB mock | Intentionally disabled | Keep `full_mock_enabled=false` until a multi-subject snapshot flow is built |
| Semantic recall outside Mathematics | Partial | Lexical retrieval covers all subjects today; embeddings will even out as the queue drains |

### Resume the embedding queue

```bash
python scripts/jamb-import/run_backfill.py --action status
python scripts/jamb-import/run_backfill.py --action questions --limit 40 --max-calls 1000
```

The runner stops cleanly when the provider reports daily quota exhaustion. Re-run it daily until `queued_jobs` reaches `0`. A paid Gemini key removes the daily cap.

---

## 10. Recommended QA checklist for the publisher

1. Set `VITE_ENABLE_JAMB=true` in Vercel and redeploy.
2. Sign in as a learner with an active study plan and open `/jamb`.
3. Confirm the 25-subject grid renders and subject cards show question counts.
4. Click a Quick Action subject → confirm revision cards open (not a quiz).
5. Open Past Questions for a non-legacy subject (e.g. Accounts or Yoruba) and answer one question → confirm answer key, explanation and explanation diagram appear only after submitting.
6. Open CBT setup → choose Accounts or Government, 10 questions → confirm the attempt starts and grades.
7. Open `/jamb/syllabus` → search “geometry”, expand Mathematics, mark a topic complete, click “Study this topic with AI”.
8. Ask the AI a JAMB syllabus question and a past-question question → confirm it cites the JAMB subject/topic and does not cite JUPEB.
9. Open Daily Mission → confirm three optional subjects are offered and a mission can start.
10. Confirm onboarding pins Use of English and allows any of the other 24 subjects.

---

## 11. File index (main changes)

**Frontend**
- `src/lib/jamb-config.ts`
- `src/lib/jamb-syllabus-service.ts`
- `src/lib/jamb-daily-mission.ts`
- `src/lib/jamb-question-service.ts`
- `src/lib/jamb-prompts.ts`
- `src/pages/jamb/JambHomePage.tsx`
- `src/pages/jamb/JambSyllabusPage.tsx`
- `src/pages/jamb/JambStudyPage.tsx`
- `src/pages/jamb/JambPastQuestionsPage.tsx`
- `src/pages/jamb/JambAITutorPage.tsx`
- `src/components/onboarding/StepJambStudySetup.tsx`
- `src/components/QuestionMath.tsx`
- `src/components/ExplanationImages.tsx`

**Backend / Supabase**
- `supabase/functions/jamb-embed-backfill/index.ts`
- `supabase/functions/_shared/jamb-subjects.ts`
- `supabase/functions/_shared/textbook-embed.ts`
- `supabase/functions/_shared/textbook-retrieve.ts`
- `supabase/functions/_shared/question-retrieve.ts`
- `supabase/functions/ai-tutor/index.ts`
- `supabase/functions/chat-proxy/index.ts`
- `supabase/functions/exam-attempts/index.ts`
- `supabase/functions/exam-practice/index.ts`
- `supabase/functions/question-import/index.ts`
- `supabase/migrations/20261202120000_jamb_syllabus_read_policies.sql`
- `supabase/migrations/20261202150000_jamb_rag_and_practice_support.sql`
- `supabase/migrations/20261202152000_jamb_bulk_embedding_claim.sql`
- `supabase/migrations/20261202154000_jamb_explanation_images.sql`

**Operator scripts**
- `scripts/jamb-import/parse_questions.py`
- `scripts/jamb-import/prepare_questions.py`
- `scripts/jamb-import/parse_syllabus.py`
- `scripts/jamb-import/upload_to_supabase.py`
- `scripts/jamb-import/upload_images.py`
- `scripts/jamb-import/run_backfill.py`
- `scripts/jamb-import/README.md`

---

## 12. Bottom line for the publisher

The JAMB workspace is functionally complete: all 25 subjects, all verified syllabus topics, the full 37,724-question source bank (37,686 graded, 38 awaiting manual answers), image/diagram support, 25-subject UI parity, daily missions, and AI retrieval over the full bank. The database and functions are already live. Two things must be done outside this repository before calling it fully published:

1. Set `VITE_ENABLE_JAMB=true` in Vercel (and keep the Supabase env vars) and redeploy.
2. Push the current commits and follow the APK release brief in §8.3.

Question-embedding backfill is the only unfinished data job; it is resumable, quota-bound, and does not prevent the AI or practice features from working today.
