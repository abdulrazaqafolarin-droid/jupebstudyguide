# Product Upgrade Map & Evidence Log

Status of the "SUPREME PRODUCT Upgrade" directive against the Rutex app.
This file is the execution instrument required by the directive (§6) and the
documentation record (§14). It is updated as slices land; "Done" means the
change is committed, tested and built.

Reference repository: `abdulrazaqafolarin-droid/solve-bey-` (Solvi archive).
The repository was treated as read-only and was **not cloned** into this
workspace (disk headroom ~0.7 GB). Docs `01`–`12` were studied earlier;
the asset tree was inventoried through the GitHub contents API.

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
| P0-1 | Due-question counts treated every never-studied question as "due", inflating stats and review queues | `getDueQuestions` now requires an existing schedule; `getNewQuestions` exposes unseen work; stats are honest | **Done** `83d6526` + tests |
| P0-2 | JUPEB home "Upload Textbook" quick action was a toast-only fake | Replaced with a working Whiteboard entry | **Done** `83d6526` |
| P0-3 | Companion quick actions and toolkit linked to `?review=due`, which no page implemented | Both past-question pages now support `?view=bookmarks`; links and copy target the real bookmarks list | **Done** `ce446df` |
| P0-4 | Message copy/edit/delete buttons were hover-only and unreachable on touch | Coarse-pointer media makes them visible on touch devices | **Done** `83d6526` |
| P0-5 | Floating tutor FAB and panel could sit behind the fixed bottom navigation | 84 px reserved below 768 px for drag, momentum, snap, resize, panel origin; stored positions re-clamped | **Done** `e4bfd43` |
| P0-6 | 404 sent JAMB users to the JUPEB home | 404 resolves the workspace from the path | **Done** `ce446df` |
| P0-7 | Onboarding skip could exit the whole flow | Verified already safe: skip completes the step and returns home (no change needed) | **Verified** |
| P0-8 | Presence could fail open (mark online without a live channel) | Verified: DB write only after `SUBSCRIBED` | **Verified** |
| P0-9 | Achievements/progress could leak across programmes | Verified: JAMB achievements/stats use JAMB hooks; JAMB routes gated by `VITE_ENABLE_JAMB` | **Verified** |
| P0-10 | CBT submission could dead-end | Verified: submit/expiry/error states all expose a route back to setup or JAMB home | **Verified** |

### P1 — High impact

| # | Situation | Action | Status |
| --- | --- | --- | --- |
| P1-1 | Two divergent home heroes (60 vh) pushed today's work below the fold | Shared `TodayHeader`; ~half-viewport hero on phones; Daily Mission leads both homes | **Done** `73d5ea1` |
| P1-2 | Study toolkit slides were decorative | Every slide now navigates to a real per-programme destination; Whiteboard slide added; plan badge derives its count from the slide list | **Done** `73d5ea1`, `ce446df` |
| P1-3 | No AI mascot/companion; tutor FAB was a generic chat icon | Original Kito mascot (7 states), contextual greetings/quick actions, persona prompts, global open event, whiteboard tutor mode | **Done** `83d6526` |
| P1-4 | No whiteboard on mobile web or either workspace | Full vector whiteboard with persistence, export, keyboard shortcuts, board-aware AI snapshot analysis | **Done** `83d6526` |
| P1-5 | Bottom-nav safe-area/crowding on narrow phones | Safe-area already consumed via `pb-safe`; tap padding tightened; nav/FAB/panel offsets unified | **Done** `ce446df`, `e4bfd43` |
| P1-6 | Toolkit/test coverage for rendering layer | 7 canvas/snapshot/export tests added with a mocked 2D context | **Done** `c5effac` |

### P2 — Valuable enhancements (sequence)

| # | Opportunity | Notes | Status |
| --- | --- | --- | --- |
| P2-1 | Dedicated spaced-repetition review queue screen | Stats are now honest; a real `/review` (and JAMB alias) should consume `getDueQuestions` / `getJambDueQuestionIds` instead of bookmarks | **Open** |
| P2-2 | Graph-paper / programme-aware whiteboard templates | Science students need graph paper; add a template picker and JAMB default | **Open** |
| P2-3 | Screen-by-screen IA/visual pass beyond home | Past questions, study chat, stats, friends, leaderboard, subscription, onboarding, profile, settings | **Partial** (home + navigation landed) |
| P2-4 | Design-token/theme audit with light + dark screenshots | Tokens exist (`index.css`); no measured contrast pass yet | **Open** |
| P2-5 | Motion accessibility sweep | Mascot and navy panels honour reduced motion; broader audit outstanding | **Partial** |
| P2-6 | End-to-end browser journeys | Auth-gated app; no test account, so only public screens are verifiable here | **Blocked** (credentials) |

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

---

## 4. Verification evidence

| Gate | Command | Result |
| --- | --- | --- |
| Types | `npx tsc --noEmit` | clean |
| Unit/component | `npx vitest run` | 693/693 across 89 files |
| Whiteboard model | `npx vitest run src/lib/whiteboard.test.ts` | 16/16 |
| Whiteboard render | `npx vitest run src/lib/whiteboard-render.test.ts` | 7/7 |
| Companion/hero/mascot | `npx vitest run src/lib/companion.test.ts src/components/home/TodayHeader.test.tsx src/components/companion/Mascot.test.tsx` | 28/28 |
| Lint (touched files) | `npx eslint <files>` | no errors; pre-existing warnings only |
| Production build | `npx vite build` | passes; SW precaches 171 entries |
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

---

## 6. Remaining work order

1. Due-review queue (P2-1) — now unblocked by honest stats.
2. Whiteboard templates + graph paper (P2-2).
3. Screen-by-screen P1/P2 visual pass with public-screen screenshots and
   contrast checks (P2-3, P2-4).
4. Independent review findings from the session reviewer, fixed and re-tested.
