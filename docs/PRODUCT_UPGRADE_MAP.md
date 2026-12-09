# Product Upgrade Map & Evidence Log

Status of the "SUPREME PRODUCT Upgrade" directive against the Rutex app.
This file is the execution instrument required by the directive (§6) and the
documentation record (§14). It is updated as slices land; "Done" means the
change is committed, tested and built.

Reference repository: `abdulrazaqafolarin-droid/solve-bey-` (Solvi archive).
The repository was treated as read-only and was **not cloned** into this
workspace (disk headroom ~0.7 GB). Docs `01`–`12` were studied earlier;
the asset tree was inventoried through the GitHub contents API.

See `docs/REFERENCE_FEATURE_COVERAGE.md` for the retrospective feature-by-
feature audit, including the capabilities that are deliberately not
applicable.

---

## 1. Reference inventory (licensing-first)

| Area | What exists | Reuse decision |
| --- | --- | --- |
| `docs/01`–`12` | Identity, architecture, navigation, solve pipeline, study tools, monetization, design system, animations, API reference, UX philosophy, component library, mascot | **Patterns only.** Informs information architecture, streaming answer UX, mascot behaviour, motion restraint. |
| `app-assets/lottie` | 12 compositions: loading, onboarding (981 KB), solve loading (4.0 MB), verification, VIP offer, follow-up unlock, start-shining | **Not imported.** Extracted third-party assets; 4 MB composition would be a mobile performance regression. Loading states are CSS/motion. |
| `app-assets/character` | Solvi mascot WebP/PNG frames, onboarding stills, avatar | **Not imported.** Copyrighted character. Kito is an original SVG sprite (`src/components/companion/Mascot.tsx`). |
| `app-assets/h5`, `h5-images`, `h5-fonts`, `fonts-native` | Web shell assets and fonts | **Not imported.** App already uses its own type scale; fonts would add weight without proven value. |
| `app-assets/tflite` | On-device model files | Out of scope; the app uses server-side vision via the existing AI proxy. |
| `decompiled-source`, `sdk-source` | Decompiled app and bundled SDKs | **Read for behaviour only.** No code copied, no credentials or production endpoints reused. |
| `evidence/` | Analysis state and native UI captures | Used as context; no assets transferred. |

Nothing under the reference repository was committed to this product.

---

## 2. Opportunity matrix

Legend — **Done** = shipped + verified in this session; **Partial** = shipped
a meaningful slice, more remains; **Open** = identified, not yet implemented;
**Blocked** = requires a device, credential, disk headroom or external action.

### P0 — Critical (broken journeys, security, reliability)

| # | Situation | Action | Status |
| --- | --- | --- | --- |
| P0-1 | Due-question counts treated every never-studied question as "due", inflating stats and review queues | `getDueQuestions` now requires an existing schedule; `getNewQuestions` exposes unseen work; stats are honest, and the home "Due Today" tile now opens a real overdue-only queue | **Done** `83d6526` + `/review` + tests |
| P0-2 | JUPEB home "Upload Textbook" quick action was a toast-only fake | Replaced with a working Whiteboard entry | **Done** `83d6526` |
| P0-3 | Companion quick actions and toolkit linked to `?review=due`, which no page implemented | Both past-question pages now support `?view=bookmarks`; links and copy target the real bookmarks list | **Done** `ce446df` |
| P0-4 | Message copy/edit/delete buttons were hover-only and unreachable on touch | Coarse-pointer media makes them visible on touch devices | **Done** `83d6526` |
| P0-5 | Floating tutor FAB and panel could sit behind the fixed bottom navigation | 84 px reserved below 768 px for drag, momentum, snap, resize, panel origin; stored positions re-clamped | **Done** `e4bfd43` |
| P0-6 | 404 sent JAMB users to the JUPEB home | 404 resolves the workspace from the path | **Done** `ce446df` |
| P0-7 | Onboarding skip could exit the whole flow | Verified already safe: skip completes the step and returns home (no change needed) | **Verified** |
| P0-8 | Presence could fail open (mark online without a live channel) | Verified: DB write only after `SUBSCRIBED` | **Verified** |
| P0-9 | Achievements/progress could leak across programmes | Verified: JAMB achievements/stats use JAMB hooks; JAMB routes gated by `VITE_ENABLE_JAMB` | **Verified** |
| P0-10 | CBT submission could dead-end | Verified: submit/expiry/error states all expose a route back to setup or JAMB home | **Verified** |
| P0-11 | Whiteboard route crashed on render: `onWheel` referenced a handler scoped inside an effect, so every entry point hit the error boundary | Removed the stray prop; the native non-passive wheel listener remains | **Done** + canvas smoke test |
| P0-12 | `npx tsc --noEmit` at the repo root checked zero files (solution tsconfig), hiding real type errors from the PR gate | Added `npm run typecheck` using `tsconfig.app.json`; PR workflow now uses it | **Done** |

### P1 — High impact

| # | Situation | Action | Status |
| --- | --- | --- | --- |
| P1-1 | Two divergent home heroes (60 vh) pushed today's work below the fold | Shared `TodayHeader`; ~half-viewport hero on phones; Daily Mission leads both homes | **Done** `73d5ea1` |
| P1-2 | Study toolkit slides were decorative | Every slide now navigates to a real per-programme destination; Whiteboard slide added; plan badge derives its count from the slide list | **Done** `73d5ea1`, `ce446df` |
| P1-3 | No AI mascot/companion; tutor FAB was a generic chat icon | Original Kito mascot (7 states), contextual greetings/quick actions, persona prompts, global open event, whiteboard tutor mode | **Done** `83d6526` |
| P1-4 | No whiteboard on mobile web or either workspace | Full vector whiteboard with persistence, export, keyboard shortcuts, board-aware AI snapshot analysis | **Done** `83d6526` |
| P1-5 | Bottom-nav safe-area/crowding on narrow phones | Safe-area already consumed via `pb-safe`; tap padding tightened; nav/FAB/panel offsets unified | **Done** `ce446df`, `e4bfd43` |
| P1-6 | Toolkit/test coverage for rendering layer | 7 canvas/snapshot/export tests plus 8 canvas interaction tests (draw, text, erase, Esc, click-away, imperative API) | **Done** `c5effac` + review pass |
| P1-7 | Whiteboard persistence wrote raw JSON: no sanitising, no stroke cap on write, silent quota failures | Storage codec (`parseStore`/`serializeStore`), in-memory cap with notice, "Not saved" state on write failure, flush on pagehide/visibility/unmount | **Done** |
| P1-8 | Text annotations exported/erased in the wrong box (bounds sat above the ink) | Bounds now follow the top-baseline paint direction, including multiline height; hit-test and export tests updated | **Done** |
| P1-9 | `?view=bookmarks` did nothing when the questions page was already mounted | Query-string effect switches both JUPEB and JAMB pages without a reload | **Done** |
| P1-10 | Snapshots cropped wide boards because fitting reused the interactive 25% zoom floor | `fitViewport` accepts a floor; snapshots fit the whole working area | **Done** |
| P1-11 | FAB/panel reserve used a breakpoint guess, so desktop and notched phones still overlapped the nav | Reserve is measured from the live nav height (including safe area) in both tutors | **Done** |
| P1-12 | Two Kito surfaces competed on the whiteboard route | Global tutor is suppressed on `/whiteboard` and `/jamb/whiteboard`; the board-aware panel is the only tutor there | **Done** |
| P1-13 | JAMB Kito dropped navigation actions (whiteboard, saved questions) | Empty JAMB tutor now shows quick-destination chips that close the panel and navigate | **Done** |
| P1-14 | Pan/pinch/wheel committed a React state update per pointer event, and every pointer move rebuilt the full document | Canvas batches viewport commits to one per animation frame; paper and committed ink now live in cached offscreen layers, so drawing composites two blits plus the live draft instead of repainting the grid and every stroke. Pan/zoom still intentionally repaints both layers | **Done** + layer tests |
| P1-15 | The dashboard showed a "Due Today" number but offered no way to act on it | Tile is now a labelled button that opens `/review`; schedule hydration is awaited so the queue never locks empty before dates load | **Done** + 5 tests |

### P2 — Valuable enhancements (sequence)

| # | Opportunity | Notes | Status |
| --- | --- | --- | --- |
| P2-1 | Dedicated spaced-repetition review queue screen | JUPEB `/review` ships an overdue-only deck (oldest first), honest completion summary, "review missed again", and direct links from the home tile and Kito. JAMB now surfaces a cross-subject "Due across all subjects" deck on the revision screen: reviewed due IDs are snapshotted oldest-first, fetched in bounded batches of 30 published questions (60-ID cap per request), and run through the same card, AI tutor and rating flow. Subject/year pickers remain the default entry | **Done** + batch query test |
| P2-2 | Graph-paper / programme-aware whiteboard templates | Graph paper plus **Axes** (world-origin lattice, ticks, x/y labels) and **Planner** (finite weekly page with day headers and rows) are selectable from the toolbar. Empty-board selection recenters the world origin in the viewport; persistence validation and renderer/model tests cover both | **Done** |
| P2-3 | Screen-by-screen IA/visual pass beyond home | Home, navigation and auth were already checked. Public screens re-audited live at 360×764: `/auth`, `/download`, `/install`, and the 404 all render with clear hierarchy, readable gold CTAs and honest copy. Auth inputs gained `autocomplete="email"` / `current-password` for password-manager pairing. Authenticated screens remain gated | **Partial** (all public screens; authenticated still gated) |
| P2-4 | Design-token/theme audit with light + dark screenshots | Semantic tokens now pass a measured WCAG AA check for 12 text pairs in both themes, enforced by `design-tokens-contrast.test.ts`. Light action gold/teal deepened, dark muted/destructive adjusted, display gradient follows the theme, and onboarding preview tokens are parity-tested | **Done** (token math; live-screen screenshots still blocked by auth) |
| P2-5 | Motion accessibility sweep | Full sweep: a global `prefers-reduced-motion` block kills the utility animations (`animate-in-*`, `animate-float`, `animate-mesh`, `animate-spin`, `animate-pulse`, `animate-bounce`, `animate-ping`), disables smooth scrolling and layout width/flip transitions. Component-level `useReducedMotion` now gates the hero mesh/orbs, achievement/confetti/popup loops, subject cards, syllabus/jamb-syllabus staggers, settings/stats entrances, `PageTransition`, auth mode swaps, chat message/slide/typing/FAB motion, quiz/timer warning pulses, voice-note waveform, voice-recorder spinners, typing dots, elite badges, discover/friends rows, year accordions, jump grid, question viewer and result rows | **Done** |
| P2-6 | End-to-end browser journeys | Playwright `@playwright/test` harness added (`playwright.config.ts`, `e2e/public.spec.ts`, `npm run test:e2e`). Seven public-route tests pass: auth form, download, install, programme self-guard, 404, protected-route redirect, and the new study-tool route guard. Runs on the placeholder-env dev server; authenticated journeys still need a real test account | **Done** (public routes) / **Blocked** (authenticated) |
| P2-7 | Reference solve loop was still absent: no photo-first question flow | **Snap & Solve** (`/snap`, `/jamb/snap`): camera or gallery photo, compression, preview/replace/remove, optional subject and “what I’m stuck on” note, streamed structured answer (asks → given → method → working → final answer → exam tip), stop/retry, copy, quick follow-ups, and a text-only 20-item history per user/programme. Photos are never persisted. Reuses the existing vision/streaming proxy; no provider details exposed | **Done** + 9 logic tests + 4 page tests |
| P2-8 | Reference scientific calculator was absent | Parser-backed **scientific calculator** (`/calculator`, `/jamb/calculator`): precedence, powers, brackets, implicit multiplication, factorial, percent, DEG/RAD trig, inverse/hyperbolic/log/root functions, `Ans`, memory, 24-entry history, keyboard and 360 px keypad. No `eval`; friendly domain errors | **Done** + 11 engine tests + 6 page tests |
| P2-9 | New surfaces used generic cards instead of the app's liquid-glass + toolkit motion language | Snap & Solve and the calculator now use `syllabus-glass-page`/`glass-bar`/`glass-card`/`glass-chip` and the shared `fastSpring`/stagger tokens; calculator keys keep press-feedback-only motion (100+ presses/day gate), Snap adds gated stagger, Kito `thinking` state and capture-tile springs; gold equals key via `--gradient-gold` | **Done** — touched tests 20/20, typecheck/lint/build/E2E 7/7 |

---

## 3. Design decisions recorded

- **Kito is original.** Chalk-sprite SVG, 7 states, reduced-motion aware. No
  Solvi art, names, or animation files were reused.
- **One whiteboard implementation, two routes.** `/whiteboard` and
  `/jamb/whiteboard` share code; storage is namespaced per user *and* per
  programme, so workspaces never mix.
- **Reuse existing AI plumbing.** Whiteboard chat uses `streamChat` with a JPEG
  snapshot attachment; no second AI backend or key path was introduced.
- **Motion earns its place.** The hero/toolkit keep existing motion; new
  surfaces use spring feedback and respect `prefers-reduced-motion`.
- **Action colours are measured, not guessed.** Light-mode gold/teal are deep
  (`31.5%` / `30%` lightness) so white button text and `text-primary` both clear
  WCAG AA; dark mode keeps luminous accents with dark foregrounds. The display
  gold gradient darkens in light mode and stays bright in dark mode. A
  source-token test recomputes 12 foreground/background pairs per theme and
  verifies the scoped onboarding previews mirror the active tokens.

---

## 4. Verification evidence

| Gate | Command | Result |
| --- | --- | --- |
| Types | `npm run typecheck` (`tsc -p tsconfig.app.json --noEmit`) | clean; the PR workflow uses the same command |
| Unit/component | `npx vitest run` | **768/768 across 96 files** |
| Whiteboard model | `npx vitest run src/lib/whiteboard.test.ts` | 17/17 |
| Whiteboard render | `npx vitest run src/lib/whiteboard-render.test.ts` | 10/10 |
| Whiteboard canvas | `npx vitest run src/components/whiteboard/WhiteboardCanvas.test.tsx` | 9/9 |
| Calculator engine | `npx vitest run src/lib/calculator.test.ts` | 11/11 |
| Calculator page | `npx vitest run src/pages/CalculatorPage.test.tsx` | 6/6 |
| Snap logic | `npx vitest run src/lib/snap-solve.test.ts` | 9/9 |
| Snap page | `npx vitest run src/pages/SnapSolvePage.test.tsx` | 4/4 |
| Companion/hero/mascot | `npx vitest run src/lib/companion.test.ts src/components/home/TodayHeader.test.tsx src/components/companion/Mascot.test.tsx` | 29/29 |
| Due review | `npx vitest run src/components/DueReview.test.tsx src/hooks/useStudyProgress.test.tsx` | 8/8 |
| JAMB question service | `npx vitest run src/lib/jamb-question-service.test.ts` | 14/14 incl. due-batch ordering |
| Design tokens | `npx vitest run src/lib/design-tokens-contrast.test.ts` | 25/25 (12 AA pairs × 2 themes + preview parity) |
| Auth visual check | placeholder-env dev server, Playwright at 360×764 | light + dark render correctly; gold pill, fields and gradient CTA readable |
| Public E2E | `npm run test:e2e` (Playwright 1.65.2, Chromium) | **7/7**: auth form, download, install, programme self-guard, 404, protected-route redirect, new study-tool route guard |
| Screen audit | live browser 360×764: `/auth`, `/download`, `/install`, 404 | clear hierarchy, readable CTAs, honest copy; password autofill focus was the shared browser profile, not app logic |
| Security audit | targeted OWASP/STRIDE pass over client storage, edge functions, CORS and DOM sinks | clean: JWT verified before service-role use (`admin-key-manager`, `chat-proxy`), only publishable keys in `VITE_*`, all `innerHTML`/`dangerouslySetInnerHTML` sinks are static or library-generated. Advisory: several functions still use `Access-Control-Allow-Origin: *`; CSP `frame-ancestors` is ignored in `<meta>` (serve CSP as an HTTP header in production) |
| Lint (touched files) | `npx eslint <files>` | no errors; pre-existing warnings only |
| Production build | `npx vite build` | passes; SW precaches 177 entries |
| Reference repo integrity | not cloned; API inventory only | no changes, no assets committed |

---

## 5. Outstanding blockers

1. **No Android device attached** — WebView/PWA on-device QA (touch drawing,
   pinch zoom, install, safe areas) cannot be executed here.
2. **No test account / auth fixture** — authenticated browser journeys are not
   runnable in this environment; public screens are the only visual checks.
3. **Disk headroom (~0.7 GB)** — avoids reference clone and large tooling
   installs.
4. **JAMB bank backfill** — paused at 6,269 / 34,439 (AI quota); 38 questions
   need manual correction.
5. **Published APK untouched** — 332301 / 2.0.1323.1, SHA-256
   `91d655abb3d87a4c4a45147df60ee7fa4943f65e1b11a67e8dba5730ac6c41ca`.
6. **Authenticated browser journeys remain unverified** — the public-route
   Playwright suite is in place, but real account data is unavailable, so
   protected screens still rely on component, canvas and token tests. The
   suite runs against the placeholder-env dev server by design.

---

## 6. Remaining work order

1. Commit this batch once authorised: whiteboard Axes/Planner templates, the
   motion-accessibility sweep, the public Playwright suite, the auth
   autocomplete fix, **Snap & Solve**, and the **scientific calculator**.
2. Measure the layered whiteboard renderer (now with two extra templates) on
   the low-end test device and tune only if pan/zoom regresses.
3. On-device whiteboard, companion, Snap camera and calculator QA once a device
   is attached.
4. Add authenticated E2E once a dedicated test account exists (including a real
   Snap solve and calculator flow).
5. Optional hardening: move CSP to an HTTP header and tighten
   `Access-Control-Allow-Origin` on the remaining edge functions.
6. Next reference batches (see `REFERENCE_FEATURE_COVERAGE.md` §7): document →
   study-set generation, printable revision sheet, match/learn modes,
   multi-photo Snap and crop/rotate.
