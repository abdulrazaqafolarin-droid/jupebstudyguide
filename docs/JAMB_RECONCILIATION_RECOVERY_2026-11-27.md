# JAMB answer-queue and source recovery — 27 November 2026

## What was recovered

The GitHub Actions artifact `jamb-source-intake-bundle` (artifact ID `15095018017`, run `45774184243`, created 26 November 2026) was downloaded and inspected. The 2.4 MB ZIP contains the four generated review-only subject packages, the four matching original text files, a README and an import audit. It is a source-intake bundle, not the missing hand-edited v17 answer queue.

| Source package | Candidate records |
|---|---:|
| Physics | 896 |
| Chemistry | 1,940 |
| Biology | 1,833 |
| Use of English | 3,914 |
| **Total** | **8,583** |

The candidate packages preserve source question text, options, source references, figure descriptions, passage data (where extracted) and validation errors. They do not supply independently verified answer keys. The importer intentionally leaves answer keys and explanations blank and keeps every candidate in review.

## Historical 526 target versus current strict-parser comparison

The saved v9 manifest and v17 progress summary preserve the historical 526-question work target:

| Subject | Historical 526 target |
|---|---:|
| Physics | 130 |
| Chemistry | 111 |
| Biology | 175 |
| Use of English | 110 |
| **Total** | **526** |

A newer exact-parser/source-to-database reconciliation on 26 November identifies 542 missing strict subject/reference pairs:

| Subject | Current strict comparison | Difference |
|---|---:|---:|
| Physics | 133 | +3 |
| Chemistry | 124 | +13 |
| Biology | 175 | 0 |
| Use of English | 110 | 0 |
| **Total** | **542** | **+16** |

The 16-pair discrepancy is confined to Physics and Chemistry. The old per-question v17 master queue and subject JSONs were not found in the current repository tree or the fully enumerated Library. The v17 summary records 169 letter drafts, 51 concept-only solutions and 306 still without answer/concept, but does not contain the identities of those 526 records. Therefore the new 542 rows must not be represented as a recovered v17 queue, and they must not silently replace the 526 work target.

Two of the 542 missing pairs overlap repeated printed source references: Physics 1981:Q4 and 1993:Q12. Each occurs twice in the source text with different question wording, so source occurrence must be reviewed before deciding whether a single source reference represents one item or a variant.

## Current source/database exceptions

The 26 November comparison records:

- 97 live reference groups outside the current strict four-source packages.
- Eight repeated live subject/reference groups (16 rows).
- 99 repeated source-reference groups (199 source occurrences) within the source files.

The 97 out-of-source groups have heuristic text-comparison classes:

| Class | Groups |
|---|---:|
| Strong wording match under the same reference | 27 |
| Partial wording match under the same reference | 7 |
| Reference token present, but wording differs or remains diagram-sensitive | 38 |
| Strong wording match under another reference | 5 |
| Partial wording match under another reference | 4 |
| No meaningful source-block match | 16 |
| **Total** | **97** |

These text-similarity classes are triage only, not proof of identity, correctness or a safe source-reference change. The five strong and four partial alternate-reference matches require manual source comparison. Do not bulk-correct references or insert the 542 items based on this table.

## Answer-key status and safe boundary

Current Supabase read-only checks confirm:

- 7,630 JAMB questions.
- All 7,630 questions remain `hidden=true` and `review_status='needs_review'`.
- All 7,630 have a protected answer-key row; all remain `needs_review`; zero are approved.
- The migration `20261125194350_add_jamb_answer_draft_confidence` is applied and the columns `confidence_level`, `confidence_note`, `evidence_reference` and `draft_version` are present.
- The migration `20261126101025_jamb_protect_answer_key_storage` is applied. It cleared legacy JAMB answer/explanation values from `study_questions`, preserving the protected rows in `study_question_answer_keys`.
- The live `question-import` Edge Function is active at v8 and includes the answer-draft-only action with hidden/needs-review guards and version conflict checks.
- The answer-key and JAMB admin audit tables have RLS enabled; anon/authenticated have no SELECT privilege; service_role retains its server-side access.

The six previously reviewed records retain their saved confidence/evidence metadata. This remains triage metadata, not verification. No question was approved or published in this reconciliation pass.

## Next work sequence

1. Recover or regenerate the exact per-question v17 work file if it is still available elsewhere; otherwise reconstruct a **new** candidate-level queue from the recovered source bundle and clearly keep it separate from the historical 526 target.
2. Explain the +3 Physics / +13 Chemistry discrepancy using source occurrence, section boundaries and question numbering—not counts alone.
3. Resolve the nine alternate-reference matches and 38 wording/diagram-sensitive out-of-source records individually.
4. Review missing diagrams and English passage/literary context before assigning answers.
5. Only save answer drafts with exact option matching, evidence, a confidence note and audit history; keep all keys unapproved until an independent human review and source-rights confirmation.

No questions were inserted, deleted, approved, unhidden or published by this source reconciliation.

## Alternate-reference review completed — 27 November 2026

Nine of the strongest/partial alternate-reference candidates from the outside-source CSV were compared with the live question rows and the original Biology/English source text. The item-by-item decisions are in `docs/JAMB_OUTSIDE_SOURCE_ALT_REFERENCE_REVIEW_2026-11-27.csv`.

- **One probable duplicate/reference error:** Biology 1991:Q49 is the fertilizer-loss question that the original Biology source prints as 1991:Q41. The live bank already contains the same question and options under 1991:Q41. Keep Q41 as the source-matched row and treat Q49 as a soft-deduplication candidate; no row was modified or deleted.
- **One preserved duplicate printed number:** English 1981 has two different source questions both printed as Q29. The second is correctly kept separately as the normalized Q29b record.
- **One sequence/OCR exception retained:** English 1986:Q85 appears between Q84 and Q86 in the source sequence although its extracted leading numeral is “5.” Keep Q85 hidden pending original page-image confirmation.
- **One source-number collision:** English 1988 has two different source questions both printed as Q39 (“concerted effort” and “cupboard love”). The live bank has them under Q38 and Q39; preserve both until the source page/variant confirms a suffix or alternate reference.
- **Four other records are not proven duplicates:** the adjacent 2015 and 2016 novel questions are distinct stems; 2016:Q77 and 2019:Q77 share a generic collocation but are year-scoped; 2018:Q11 has missing passage context; and 2016:Q70 / 2018:Q70 repeat the same sentence/options in different years. Preserve them pending page-level verification.

No source reference, answer, key state, question visibility or database row was changed during this review.


---

## Live repository and Supabase snapshot — 2 December 2026

This is a read-only monitoring supplement. The 26–27 November figures above remain the historical snapshot for the earlier four-file intake; they must not be represented as the current database counts.

### 1. Repository inventory and source integrity

Current main is at **cb63cad0004fab109c7161fcccd1289b8b22332c** (2 December 2026 14:58:55 UTC). The four original source files are unchanged across the active JAMB branches inspected, including feat/jamb-30-day-syllabus-plan, feat/jamb-manager-exact-jupeb-ui-2026-12-02, feat/jamb-past-questions-shared-jupeb-flow-2026-12-02, feat/jamb-question-manager-jupeb-parity-2026-12-02, feat/jamb-programme-subscription-countdown-2026-11-26, feat/rutex-jamb-workspace, and the two English reconciliation branches. The older audit/biology-past-questions-2015 and audit/chemistry-question-bank-2026-11-08 heads do not contain the four source files or the current reconciliation manifests.

The actual file list in commit **e51149ab264b1d2541b31e92cc51e8f4bfdfca3f** is **51 paths**, not 81: 25 root-level syllabus text files, 25 JAMB/By_Subject question files, and one JAMB/All_JAMB_Questions.txt. The current tree likewise contains 25 subject files under JAMB/By_Subject/. This is a repository inventory discrepancy to resolve before treating the earlier 40+40 file inventory as complete.

The four original intake files on main were read as exact GitHub file bytes and SHA-256 calculated over those bytes using the connected database's pgcrypto implementation. These hashes are **not** yet private-Storage verification hashes because no object is present in the required private bucket.

| Original source | Bytes | SHA-256 |
|---|---:|---|
| Physics.txt | 228,535 | 5e6ab693daf193ebd67c66295319a57c1c678a8b450ba656a51b420219df5d68 |
| Chemistry.txt | 415,004 | 40e910fe3ae441e14e009b42f7ce1ef8149ba39f65360fa132c168f7394ae2ed |
| Biology.txt | 365,545 | 3fd63af2c12f8a3d79e9455ad6d3e31f633e0c1628fd1009269ef68152ca0c84 |
| JAMB_english_READABLE.txt | 1,125,103 | 8a9056392f771754284bda228f21e0ef803ac335376bffb5dbe063fd72cc42cc |

### 2. Current 25-subject question-file crosswalk

A lightweight structural pass was run against all 25 JAMB/By_Subject/*.txt files. In every file, the declared header count equals the number of parsed Qn. [ID n] blocks; every file's internal IDs are unique. This is a source-structure check, not a full question/answer correctness review.

The live database uses the stable ID form jamb-{subject}-{source ID} and source_ref = JAMB/By_Subject/<file>#ID <source ID>. Every live row maps to an ID in its subject file; no database IDs outside the corresponding source file were found. **37,474 of 37,724 source IDs are present by stable ID; 250 source IDs have no matching row.** This is a useful ID-level reconciliation, but it is not yet an exact stem-and-options content comparison. The 250 IDs must therefore remain candidate gaps, not automatically accepted import records.

| Subject | Source blocks / IDs | Live rows / IDs present | IDs not represented |
|---|---:|---:|---:|
| Mathematics | 2,663 | 2,655 | 8 |
| Use of English | 4,929 | 4,914 | 15 |
| Chemistry | 2,602 | 2,599 | 3 |
| Physics | 2,631 | 2,624 | 7 |
| Biology | 2,662 | 2,660 | 2 |
| Geography | 2,574 | 2,562 | 12 |
| Literature in English | 2,639 | 2,508 | 131 |
| Economics | 2,617 | 2,614 | 3 |
| Commerce | 1,793 | 1,785 | 8 |
| Accounts / Principles of Accounts | 1,702 | 1,698 | 4 |
| Government | 2,544 | 2,536 | 8 |
| Christian Religious Knowledge | 2,601 | 2,596 | 5 |
| Agricultural Science | 711 | 708 | 3 |
| Islamic Religious Knowledge | 1,319 | 1,307 | 12 |
| History | 825 | 822 | 3 |
| Fine Arts | 130 | 125 | 5 |
| Music | 94 | 94 | 0 |
| French | 341 | 338 | 3 |
| Yoruba | 158 | 155 | 3 |
| Igbo | 365 | 364 | 1 |
| Arabic | 80 | 80 | 0 |
| Home Economics | 480 | 475 | 5 |
| Hausa | 480 | 476 | 4 |
| Computer Studies | 371 | 370 | 1 |
| Physical Education | 413 | 409 | 4 |
| **Total** | **37,724** | **37,474** | **250** |

The 250 unrepresented source IDs (file-internal IDs, not printed year/question references) are:

~~~text
mathematics: 2866, 29994, 30883, 32612, 33124, 33143, 47579, 78161
use_of_english: 10621, 10772, 10840, 11029, 11186, 11469, 11725, 12401, 1346, 14857, 14925, 14951, 15217, 44794, 44846
chemistry: 31673, 41231, 79700
physics: 29015, 29320, 41307, 46395, 46431, 67825, 78993
biology: 29650, 56106
geography: 41189, 65192, 66199, 68122, 68125, 68138, 68169, 68170, 68217, 71284, 75447, 75462
literature_in_english: 12808, 13160, 13170, 3215, 44660, 44670, 56986, 56987, 56988, 56989, 56990, 56991, 56992, 56993, 56994, 56995, 56997, 56998, 56999, 57000, 57001, 57002, 57003, 57004, 57045, 57046, 57047, 57048, 57049, 57050, 57051, 57052, 57053, 57054, 57055, 57056, 57057, 57058, 57059, 57060, 57061, 57062, 57063, 57064, 57065, 57066, 57067, 57068, 57069, 57070, 57071, 57072, 57073, 57074, 57076, 60259, 60260, 60261, 60262, 60263, 60264, 60265, 60266, 60267, 60268, 60269, 60270, 60271, 60272, 60273, 60274, 60275, 60276, 60277, 60279, 60280, 60281, 60282, 60309, 60310, 60311, 60312, 60313, 60314, 60315, 60317, 60318, 60319, 60321, 60322, 60324, 60326, 60327, 60328, 60329, 60330, 60331, 60332, 60333, 60334, 60335, 60336, 60337, 60621, 62112, 62114, 62116, 62117, 62119, 62120, 62121, 62122, 62124, 62125, 62126, 62130, 62135, 62136, 62137, 62139, 62141, 62142, 62143, 62144, 62146, 62147, 67085, 67087, 67088, 67090, 67091
economics: 10761, 11031, 60366
commerce: 2173, 41679, 41752, 55770, 7580, 79218, 79360, 79362
accounts: 47780, 47830, 5752, 6188
government: 2742, 2756, 28276, 28719, 28791, 28935, 29374, 44529
crk: 40485, 40486, 41303, 75631, 75638
agricultural_science: 55888, 68090, 78425
irk: 31694, 31973, 32195, 63966, 64036, 64586, 64599, 65683, 65692, 68465, 78680, 78750
history: 32998, 32999, 33000
fine_arts: 75310, 75311, 75317, 75318, 75319
french: 48123, 48160, 48200
yoruba: 79506, 79734, 79736
igbo: 73998
home_economics: 73282, 73370, 73540, 73582, 74914
hausa: 73755, 73894, 73906, 74076
computer_studies: 67802
physical_education: 68231, 68290, 70711, 76502
~~~

### 3. Live database state and syllabus provenance

The connected JAMB database currently contains **37,474** question rows. All 37,474 are already review_status='published' and hidden=false; all have an approved answer-key row with a non-empty answer and explanation. This is the pre-existing live state, not a change made by this monitoring run. None has source_batch_id or source_page. All 37,474 source_ref values are internally consistent with the source document path and stable ID.

Question attachments: 1,744 rows have at least one question image; 281 have explanation images. A broad text-keyword check found 490 rows whose question text mentions a diagram/figure/label but which have no question-image attachment; this is a **review heuristic**, not proof that all 490 need an image. The database has 1,396 passage-cue questions by the same text heuristic; this is not a verified missing-passage count. The committed legacy diagram reconstruction backlog still contains 189 rows; no diagram/passage item was resolved in this run.

The live 2027 syllabus version is 2027.1 (d1c973cd-e90b-4842-92b0-718105d8b59c) with 831 topic rows across 25 subjects, all marked published. Its source_sha256 and verified_by are null, so publication provenance is not auditable from those columns yet. No syllabus records were changed.

### 4. Historical four-file queue — still not reconciled to the 8,072 target

The four-file intake report remains a separate source scope: 8,583 raw parser candidates, a working target of 8,072 distinct questions, the historical 526-item queue, and the newer 542 strict-reference list. The 542 CSV contains 542 unique subject/reference pairs. Its printed references use YYYY:Qn, whereas the current 37,474-row database stores JAMB/By_Subject/<file>#ID n. A literal join therefore finds 0 of 542 references, but that is a namespace mismatch—not evidence that all 542 question contents are missing. The old list still needs question-stem, options, passage and diagram comparison against the current database.

The 76-versus-97 outside-source discrepancy is also unresolved: the committed 26 November outside-source CSV contains 97 rows; the 76 figure survives in the earlier report history, but no updated item-by-item reconciliation is recorded here. The prior audit's 99 repeated source-reference groups (199 occurrences), eight repeated database reference groups (16 rows), and duplicate-candidate decisions remain open evidence, not permission to delete by reference. Preserve the distinct Biology 1981:Q47 and 1995:Q26 items and English 1981:Q29b; keep the other alternate-reference and soft-deduplication decisions pending page/content checks.

### 5. Import gate, rights and staging

The private question-source-documents Storage bucket exists but currently has **zero objects**. There are **zero JAMB question-import batches** and **zero staged items**. The four legacy files' GitHub-byte hashes above have not been verified against a private Storage upload. Historical positive rights audit notes exist for the four legacy documents, but two English answer-only correction audit entries explicitly have rights_confirmed=false; an audit note is not a substitute for the required per-batch rights attestation and verified private original.

The existing question-import Edge Function checks the original private object and its SHA-256, rejects duplicate source batches, and stages items as needs_review. Approval requires an independently verified answer matching an option and a meaningful explanation. No direct SQL insert, import-stage request, approval, unhide or publish action was made in this run.

### 6. Validation and current PR/check snapshot

A structural source check passed for all 25 current subject files (header count = parsed block count; no duplicate internal IDs within a file). The repository's source-intake CI run 45774184243 on 26 November recorded successful syllabus extraction tests, source-importer tests, review-package generation, Edge Function type-checks, unit tests, lint, web build and Android debug build. Its source bundle artifact is now unavailable (GitHub returns 404), so it could not be re-inspected in this run.

Current main's latest check, Supabase Preview, failed on cb63cad; the two Vercel deployment statuses on that commit are successful. On the preceding c1b45b4 main commit, Repository Validation and Native iOS passed, while the Android APK workflow failed. Relevant open PRs remain:
- [#107 — 2016 JAMB English answer-draft reconciliation](https://github.com/abdulrazaqafolarin-droid/jupebstudyguide/pull/107): open, not merged; Vercel Preview Comments passed and Supabase Preview was skipped on its latest checked head.
- [#78 — separate JAMB study workspace](https://github.com/abdulrazaqafolarin-droid/jupebstudyguide/pull/78): open draft; TypeScript/tests/build and successor APK checks passed on its last checked head; Supabase Preview was skipped.
- [#109 — JAMB UI / 30-day syllabus planner](https://github.com/abdulrazaqafolarin-droid/jupebstudyguide/pull/109): open draft; TypeScript/tests/build and validation passed on its last checked head; the iOS simulator job failed.

### Run result

No question was staged, inserted, approved, unhidden or published; no syllabus record or production deployment was changed. The 250 stable-ID gaps above are newly enumerated source candidates, not content-verified missing questions. The 8,072 legacy target, 526/542 queue, 76/97 outside-source list and repeated-reference decisions remain separate unresolved workstreams.
