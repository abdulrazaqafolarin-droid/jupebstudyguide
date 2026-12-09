# Reference Feature Coverage Audit

Date: 2026-12-09
Reference: `https://github.com/abdulrazaqafolarin-droid/solve-bey-` (read-only)
Product: Rutex JUPEB/JAMB Study Guide

## 1. What the reference repository is

The repository is a **reverse-engineering archive of the shipped Solvely Android
app** (v3.0.6 / versionCode 126), not a reusable feature library. It contains
decompiled source, decoded resources, extracted assets, API notes and twelve
analysis documents. It was inspected through the GitHub API and raw docs only.
**It was not cloned, and no code, assets, fonts, Lottie files, names or
production endpoints were copied.**

The reference is useful as a behavioural map: what a mature photo-solver app
does, how it streams an answer, which study tools it offers, and how its mascot
supports the loop. The product here is a different product — a JUPEB/JAMB study
guide, not a general photo-math solver — so several reference capabilities are
deliberately not applicable.

The two flagship companion features in this product are original work:

- **Kito** is an original SVG chalk-sprite (`src/components/companion/Mascot.tsx`),
  with seven states, contextual greetings, quick actions and tutor/whiteboard
  surfaces. No Solvi character art was used.
- **The whiteboard** is an original vector canvas. The reference archive
  documents camera crop and answer annotations, not a general-purpose
  whiteboard, so this is not a port; it is a product-native capability that was
  built and tested here.

## 2. Classification summary

| Classification | Count | Meaning in this audit |
| --- | ---: | --- |
| Already implemented and verified | 11 | Works in the product and has code/test evidence |
| Implemented but incomplete | 1 | Core works; a meaningful part of the reference parity is absent |
| Partially adapted | 17 | Same user need is met by a different or narrower implementation |
| Not implemented | 5 | Deliberate gap; candidate for a future batch |
| Not applicable | 6 | Different architecture, product identity or legal constraint |

“Verified” means there is a route, a component or library with tests in this
repository. It does not mean the feature was exercised on an Android device;
on-device QA is still blocked by the missing device and test account.

## 3. Coverage matrix

### 3.1 Core solve loop

| # | Reference capability | Reference evidence | Our product | Classification | Notes / decision |
| --- | --- | --- | --- | --- | --- |
| 1 | Camera capture, crop overlay, flash, gallery import | `docs/04-solve-pipeline.md` §1–2 | **Snap & Solve** (`/snap`, `/jamb/snap`) captures with `capture="environment"` or imports a photo, compresses large images, previews and removes them | **Partially adapted** | New batch. Crop overlay and multi-photo are not included; the prompt asks for one clear question. |
| 2 | Multi-photo / multiple question detection | `04` §1, §4 | Single photo per solve | **Not implemented** | Deliberate: the existing AI proxy takes one attachment per message. One-question-at-a-time is clearer for study. |
| 3 | On-device TFLite question detection | `04` §1, `docs/01` | No on-device model; the photo is read by the existing authenticated vision path | **Not applicable** | Different architecture. Shipping a mobile model would add significant bundle size and a second inference path. |
| 4 | OCR + question-type classification state machine | `04` §4 | Kito reads the image and classifies the question implicitly in the prompt; the structured answer starts with “What the question asks” | **Partially adapted** | Same user outcome; no separate OCR/classification event stream. |
| 5 | Streaming answer, thinking/loading states, stop | `04` §4 | `streamChat` streams deltas; tutor, study chat and Snap all show streaming state and a stop button | **Already implemented and verified** | `src/lib/ai-service.ts`, chat/tutor components, Snap page. |
| 6 | Multi-model answer verification | `04` | One AI proxy | **Not applicable (currently)** | No second provider/model entitlement in the product; adding one would change cost and latency without a proven need. |
| 7 | Answer detail: steps, final answer, charts, tables, videos, gallery | `04` §4–5 | `MathRenderer` renders steps and LaTeX; question images use `QuestionImage`/`LazyImage` | **Partially adapted** | Steps and maths are real. Generated charts/videos are not produced; the product teaches with worked steps and question illustrations. |
| 8 | Follow-up chat on one problem | `04` §5 | Global tutor/chat plus in-page Snap follow-ups with quick prompts and a free-text box | **Already implemented and verified** | Snap keeps the question context and saves follow-ups into the same saved solution. |
| 9 | History / recents with retry | `04` §6 | Chat history, saved sessions, plus **Snap “Recent solutions”** (text only, reopen, delete, clear) | **Already implemented and verified** | New Snap history is capped at 20, and photos are never stored. |
| 10 | Per-answer feedback / rating | `04` | Not present | **Not implemented** | Low signal for this audience; better follow-up prompts and mistake explanations are already present. |

### 3.2 Study tools

| # | Reference capability | Reference evidence | Our product | Classification | Notes / decision |
| --- | --- | --- | --- | --- | --- |
| 11 | Study Sets: import photos, PDF, Word, PPT, Drive, Quizlet, YouTube, audio | `05-study-tools.md` §1.5 | `DocumentUpload`: PDF/text/image ingestion with PDF.js, Tesseract OCR, AI question extraction and saving to custom questions; document retrieval also feeds tutor context | **Partially adapted** | Photos, PDF and text work end-to-end. Word, PPT, Drive, Quizlet, YouTube and audio are not supported. |
| 12 | Study Sets: generate flashcards, quiz and study guide from material | `05` §1.7 | AI-extracted custom questions feed the quiz/review bank; flashcards and due review use the same question data; explanations and daily missions exist | **Partially adapted** | Material → questions is real. A generated study guide, named deck and deck-level study modes are not. |
| 13 | Study Set modes: flashcards, quiz, match, learn | `05` §1 | Flashcards, quiz, CBT, spaced repetition/due review | **Partially adapted** | No match or adaptive “learn until mastered” mode. |
| 14 | Study Set print / system share | `05` §1.4 | Whiteboard PNG export; no printable study-set sheet | **Not implemented** | Good future batch, but JAMB’s public question projection deliberately omits answer keys, so a cross-programme printable key needs a product/security decision first. |
| 15 | Podcasts generated from study sets | `05` §1.7–1.8 | None | **Not implemented (deliberate)** | Requires an audio generation/hosting pipeline and raises data-cost/bandwidth questions; not essential to the study loop. |
| 16 | Exam Prep: catalog, plans, diagnostics, PDF export | `05` §2 | JAMB CBT setup/attempt/results, JUPEB quizzes, 30-day syllabus plans, stats dashboard | **Partially adapted** | Exam-style practice and plans are real. A course catalog and plan PDF export are not. |
| 17 | Reuse solved history inside exam prep | `05` §2 | Saved questions, bookmarks, due review, mistake explanations | **Partially adapted** | History is reusable for practice; it is not converted into a generated study plan. |
| 18 | Scientific calculator (WYSIWYG, functions, matrices, plotting) | `05` §3 | **Scientific calculator** (`/calculator`, `/jamb/calculator`) with a real parser, DEG/RAD, trig/logs/roots/factorials, memory, history and keyboard | **Implemented but incomplete** | New batch. Matrices, function plotting and WYSIWYG MathQuill are not included; the core scientific keypad is functional and tested. |
| 19 | AI Tutor: streaming chat, stop, persistence, deep entry | `05` §4 | Global tutor, study chat, floating tutor, persistent sessions, Kito entry points | **Already implemented and verified** | Existing AI plumbing reused; no second backend. |
| 20 | Voice input / speech-to-text in tutor | `05` §4 | Voice notes are recorded and played in chat; no dictation into the composer | **Partially adapted** | Voice messages solve the same “speak instead of type” need. Browser speech recognition is inconsistent; a real implementation needs a supported STT path. |
| 21 | Tutor photo pick | `05` §4 | Chat composer accepts images/PDFs; Snap & Solve makes photo-first solving a first-class flow | **Already implemented and verified** | The vision path is the existing authenticated AI proxy. |
| 22 | Writing toolkit: AI detector, humanizer, paraphraser, plagiarism | `05` §5 | None | **Not applicable** | These are generic writing services, not exam preparation. They also require third-party detectors/plagiarism indexes and would blur the product identity. |
| 23 | Mini games | `05` §6 | Daily missions, achievements, leaderboard, streaks | **Partially adapted** | Gamification exists; there is no arcade-style mini-game. A subject-safe match game is a plausible future batch. |

### 3.3 Monetization, identity and platform

| # | Reference capability | Reference evidence | Our product | Classification | Notes / decision |
| --- | --- | --- | --- | --- | --- |
| 24 | Coins/diamonds economy and rewarded ads | `06-monetization.md` | None | **Not applicable** | The product uses programme activation, not an ad/coin economy. No ad SDK is present. |
| 25 | Subscriptions, paywall, restore, free-tier gates | `06` | `ActivationGate`, programme plans, trial countdown, admin activation codes, manual activation flow | **Partially adapted** | Access gating is real. Store billing/restore is not present; activation is intentionally manual/WhatsApp-based. |
| 26 | Push notifications and in-app banners | `06` | Capacitor push, native notification bridge, in-app notification bar, notification centre | **Already implemented and verified** | Native bridge and web fallbacks are in place. |
| 27 | Onboarding funnel: role, education, subjects, goal, exam date, social proof | `03-navigation-flows.md`, `06` | Programme selection, study setup, JAMB setup, theme, chat privacy, notifications, finish | **Partially adapted** | The learning setup is captured. Role, exam date and social proof are not. |
| 28 | Login: Google, Facebook, email link, QR | `03` | Email/password, native auth deep-link bridge | **Partially adapted** | Social providers and QR device pairing are not configured. QR login is **not applicable** to a single-screen web/PWA flow. |
| 29 | Dark mode and 18 locales | `07-design-system.md` | Light/dark token system, contrast tests, English-only UI | **Partially adapted** | Dark mode is real. Localisation is **not applicable** to the current single-language audience; adding locales is a product decision, not a code gap. |
| 30 | Design tokens, typography, components, motion | `07`, `08`, `11` | Semantic tokens, contrast tests, shared component library, reduced-motion sweep | **Already implemented and verified** | Token math and reduced-motion behaviour are covered by tests. |
| 31 | Mascot companion with contextual states | `12-mascot-solvi.md` | **Kito**: 7 states, greetings, quick actions, tutor FAB/panel, whiteboard panel, achievement celebration | **Already implemented and verified** | Original character; no Solvi art or names. 43 tests pass across Kito, whiteboard model, renderer and canvas. |
| 32 | Mascot in push, loading, history-retry and paywall states | `12` | Kito in tutor/whiteboard, loading/thinking, achievements; no mascot in push/paywall | **Partially adapted** | The core companion loop is present; the remaining states are cosmetic. |
| 33 | Generic H5 container / native bridge | `02`, `05` §5 | React SPA + Capacitor native bridges; no arbitrary H5 host | **Not applicable** | Different architecture. A generic WebView host would add attack surface without a current content pipeline. |
| 34 | Deep links | `03`, `09` | React Router routes and native auth deep-link bridge | **Already implemented and verified** | Programme-scoped routes. |
| 35 | Offline persistence / Room | `02`, `04` | Per-user local storage, cloud backup, PWA/service worker | **Already implemented and verified** | Storage is namespaced per user and programme. |
| 36 | Analytics / A-B experiments | `02`, `09` | `TelemetryMonitor` and local telemetry; no remote experiment assignment | **Partially adapted** | Diagnostics exist; server-driven experiments do not. |
| 37 | Review prompts / store ratings | `06` | None | **Not implemented (deliberate)** | A web/PWA surface cannot show the Play Store prompt; an in-app rating prompt is a product decision. |
| 38 | Search | `03`, `05` | JAMB question search service, discover/friends, chat | **Partially adapted** | Search is scoped to the question bank and social surfaces, not a global app search. |
| 39 | QR login / device pairing | `03` | None | **Not applicable** | The product is used in the same browser/PWA session; there is no second authenticated device to pair. |
| 40 | Visual answer annotations / whiteboard on a solution | `04` | Standalone interactive whiteboard with pen, highlighter, shapes, text, eraser, pan/zoom, templates, PNG export, board-aware Kito | **Already implemented and verified (original)** | The reference documents camera crop/annotation, not a general whiteboard. This is a product-native capability, not a port; 43 tests pass. |

## 4. What the earlier “SUPREME PRODUCT Upgrade” actually delivered

The earlier transformation did **not** import reference features. It delivered
original product work and hardening:

- Kito companion (original character, seven states, contextual tutor entries).
- Interactive whiteboard (vector document model, canvas, templates, persistence,
  PNG export, board-aware AI).
- Whiteboard Axes and Planner templates, with empty-board origin centring.
- Global `prefers-reduced-motion` sweep and component-level motion gating.
- Public-route Playwright harness (6/6) and screen/security audits.
- Auth autocomplete improvements and design-token contrast tests.

This was the correct response to the product brief but it did not close the
reference feature gap. This audit exists to make that distinction explicit.

### 4.1 Pre-existing coverage that this transformation did not create

Several reference needs were already met before this pass. They are credited in
the matrix but are not evidence of the transformation:

- Authenticated streaming AI tutor with image/PDF attachments, stop, retry and
  persistent chat history.
- `DocumentUpload`: PDF/text/image → OCR (Tesseract/PDF.js) → AI-extracted custom
  questions, which then feed quiz and review.
- JUPEB/JAMB past-question banks, CBT, flashcards, spaced repetition, bookmarks,
  stats, daily missions, achievements and leaderboard.
- Programme activation, manual codes, cloud backup and push notifications.
- Kito and the whiteboard were built in the earlier transformation itself, not
  imported from the reference.

## 5. New implementation in this pass

### 5.1 Snap & Solve (reference solve loop)

**Routes:** `/snap` (JUPEB), `/jamb/snap` (JAMB)

**What it does**

- Capture with the device camera (`capture="environment"`) or choose a photo.
- Compress large photos before upload; preview, replace and remove.
- Pick an optional subject and describe what is confusing.
- Stream a structured answer from Kito:
  “What the question asks → Given → Method → Working → Final answer → Exam tip”.
- Stop a stream, retry after an error, copy the solution.
- Ask follow-up questions with quick prompts; follow-ups update the saved
  solution text.
- Keep the last 20 solutions locally, per user and programme. **Photos are never
  stored** — history is text only, so storage never fills with camera images.

**Files**

- `src/pages/SnapSolvePage.tsx` — capture/preview, solve, follow-up, history.
- `src/lib/snap-solve.ts` — prompt builder, subject validation, history
  sanitisation/cap, preview formatting.
- `src/lib/snap-solve.test.ts` — 9 tests.
- `src/pages/SnapSolvePage.test.tsx` — 4 component tests (capture flow, streamed
  solution, follow-up context, friendly error).
- Routes in `src/App.tsx`; toolkit slide and home quick actions in both
  workspaces.

**Privacy and trust**

- Reuses the existing authenticated `chat-proxy` vision path; no provider,
  model, quota, token or raw error is shown to the student.
- Photo is sent only when the student taps Solve.
- The page warns that a photo can miss a symbol and that the student should
  check the question and write the steps themselves.

**Not included**

- Crop overlay, multi-photo batches and on-device question detection.
- Saving the photo itself (deliberate).
- Multi-model verification (no second provider).

### 5.2 Scientific calculator (reference calculator tool)

**Routes:** `/calculator` (JUPEB), `/jamb/calculator` (JAMB)

**What it does**

- Real expression parser (no `eval`) with precedence, right-associative powers,
  unary signs, brackets, implicit multiplication (`2pi`, `3(4+1)`), factorial,
  percent, constants and `Ans`.
- Trigonometry with DEG/RAD, inverse trig, hyperbolic functions, log/ln,
  roots, absolute value, rounding, `log(x, base)`.
- Memory (MC/MR/M+/M−), 24-entry history, copy result, keyboard input and a
  scientific keypad sized for 360 px.
- Friendly errors for division by zero, non-real roots, domain errors, bad
  factorials and overflow.
- Per-user, per-programme history storage.

**Files**

- `src/lib/calculator.ts` — tokenizer, parser, evaluator, formatting, history.
- `src/lib/calculator.test.ts` — 11 engine tests.
- `src/pages/CalculatorPage.tsx` — UI, keyboard, memory, history.
- `src/pages/CalculatorPage.test.tsx` — 6 component tests.
- Routes, toolkit slide and home quick actions in both workspaces.

**Not included**

- Matrices, function plotting and WYSIWYG MathQuill-style editing.
- The reference’s hand-off from calculator result into the solve pipeline.

### 5.3 Design-language pass (native UI/UX alignment)

Both new surfaces were restyled from generic cards to the app's own material and
motion system, so they read as product-native rather than pasted on:

- **Liquid glass (iOS-26 style):** `syllabus-glass-page` ambient backdrop,
  `glass-bar` sticky headers, `glass-card` panels and `glass-chip` keys, chips
  and rows — the same utilities the syllabus and subscription surfaces use. No
  new CSS was invented; tokens were extended, not forked.
- **Calculator motion gate:** a 100+ presses/day tool gets press feedback only
  (`active:scale-[0.97]`, 100 ms, named properties, `motion-reduce` safe) and
  **no** entrance or ambient animation. The equals key uses the existing
  `--gradient-gold` token.
- **Snap motion budget:** occasional-use surface, so capture tiles carry the
  home page's `fastSpring` hover/press springs, new history rows stagger in at
  40 ms (transform + opacity only, `useReducedMotion`-gated), and Kito appears
  in his `thinking` state beside the streaming status line.
- **Contrast preserved:** the active subject chip stays solid `primary` on
  `primary-foreground` (not glass), destructive errors keep their semantic
  styling, and every glass surface inherits the token-validated text pairs.

## 6. Verification

| Gate | Command | Result |
| --- | --- | --- |
| Types | `npm run typecheck` | clean |
| Unit/component (full) | `npx vitest run` | **768/768 across 96 files** |
| Calculator engine | `npx vitest run src/lib/calculator.test.ts` | 11/11 |
| Snap logic | `npx vitest run src/lib/snap-solve.test.ts` | 9/9 |
| Calculator page | `npx vitest run src/pages/CalculatorPage.test.tsx` | 6/6 |
| Snap page | `npx vitest run src/pages/SnapSolvePage.test.tsx` | 4/4 |
| Mascot + whiteboard | `npx vitest run src/lib/whiteboard*.test.ts src/components/companion/Mascot.test.tsx src/components/whiteboard/WhiteboardCanvas.test.tsx` | 43/43 |
| Toolkit integration | `npx vitest run src/components/study-toolkit/StudyToolkitCarousel.test.tsx` | 5/5 (8 slides) |
| Lint (touched files) | `npx eslint <files>` | no errors; pre-existing warnings only |
| Production build | `npx vite build` | passes; PWA precaches 177 entries; only the pre-existing >500 kB chunk warning |
| E2E | `npm run test:e2e` | **7/7**: auth form, download, install, programme self-guard, 404, protected-route redirect, and new study-tool route guard |

## 7. Remaining high-value gaps

Ordered by value-to-effort:

1. **Study-guide/deck generation from a document** — extend `DocumentUpload`'s
   existing material → questions pipeline into named decks, flashcards and a
   written study guide, with a clear consent step. This is the largest remaining
   reference capability.
2. **Printable revision sheet / system share** — needs a decision on exposing
   answer keys for JAMB public questions; JUPEB already has the data.
3. **Match / adaptive learn modes** — a subject-safe recall game on top of the
   existing question bank.
4. **Multi-photo Snap** — allow up to 3 photos for a multi-part question, with a
   combined prompt.
5. **Crop/rotate before solve** — improves OCR quality without a new backend.
6. **Speech-to-text dictation** — needs a reliable STT path and privacy copy.
7. **Exam-date planner** — capture a target date and pace the 30-day plan.
8. **Store billing / restore** — only if the product moves beyond manual
   activation.
9. **Review prompt / in-app rating** — only with a real feedback loop.

## 8. Legal and identity guardrails

- The reference is a proprietary app archive. This work used **behavioural
  patterns only**; no decompiled code, assets, Lottie, fonts, names or
  production endpoints were copied.
- Kito remains original. The whiteboard remains original.
- New prompts are written for this product, not lifted from the reference.
- No new provider, model, key, quota or error string is exposed in user-facing
  copy.
- The reference repository was not cloned and was not modified.
