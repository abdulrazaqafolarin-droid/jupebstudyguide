# Whiteboard & Kito Companion

## Overview

Two linked features shipped together:

1. **Whiteboard** (`/whiteboard`, JAMB alias `/jamb/whiteboard`) — a real drawing
   workspace with pen, highlighter, shapes, text, a stroke-based eraser,
   undo/redo, pan/zoom, grid/dots/ruled/graph/blank paper, PNG export, multiple
   boards, and a board-aware AI panel.
2. **Kito companion** — the app-wide AI tutor persona. Kito appears in the
   floating tutor FAB and panel (both workspaces), greets contextually, offers
   page-aware quick actions, and can be summoned from the sidebar menu
   ("Ask Kito") or the home quick actions.

Both workspaces share one implementation; the JAMB alias keeps the user inside
the JAMB workspace (storage, prompts and routing stay programme-scoped).

## Architecture

```
src/lib/whiteboard.ts          Pure document model: strokes, history, viewport,
                               eraser, sanitisation, storage schema. No React.
src/lib/whiteboard.test.ts     16 unit tests over the model.
src/lib/whiteboard-render.ts   Canvas painting, pressure-aware ink, backgrounds,
                               PNG export, AI snapshot rendering. Exposes
                               separate paper and ink layers for caching.
src/components/whiteboard/
  WhiteboardCanvas.tsx         Pointer/pinch canvas with imperative API
                               (fitToContent, zoomIn/Out/Reset, getSize).
                               Caches paper and committed ink offscreen, then
                               composites them plus the live draft per frame.
  WhiteboardToolbar.tsx        Tools, colours, sizes, backgrounds, zoom, export,
                               save status, "Ask Kito".
  WhiteboardAIPanel.tsx        Board-aware chat: snapshot toggle, streaming,
                               stop/retry/copy, "Add to board".
src/pages/WhiteboardPage.tsx   Boards CRUD, autosave, shortcuts, AI orchestration.
src/components/companion/
  Mascot.tsx                   Kito SVG sprite (7 states, reduced-motion aware).
  CompanionQuickActions.tsx    Contextual suggestion chips (prompt or navigate).
src/lib/companion.ts           Companion context model, page detection,
                               greetings, quick actions, persona prompts,
                               COMPANION_OPEN_EVENT.
src/hooks/useCompanion.ts      useCompanionContext() + useCompanionOpen(handler).
```

### Data model

- Boards persist per user **and** per programme via `useUserStorage`
  (`u:<userId>:whiteboard-v1:<program>`). JUPEB and JAMB boards never mix.
- The document is an immutable stroke list; history is a capped undo/redo
  stack (60 entries) committed on pointer-up, background change, clear, and AI
  "Add to board". Eraser gestures commit once per gesture.
- Autosave is debounced (550 ms) after each history change; storage writes are
  serialised and sanitised on read.

### AI integration

- The whiteboard panel reuses `streamChat` (the same proxy as every other AI
  surface) with `WHITEBOARD_TUTOR_PROMPT` plus the shared companion persona.
- "Check my working" style actions attach a JPEG snapshot of the board
  (rendered via `renderDocumentSnapshot`, capped at 1200×900) through the
  existing vision attachment path.
- "Add to board" strips markdown/LaTeX control characters and inserts a text
  stroke at the viewport centre. Tutor replies never include provider, API or
  error internals (enforced in the persona prompt).

### Companion integration points

- `FloatingAITutor` (JUPEB) and `JambFloatingAITutor` (JAMB): Kito face in the
  FAB and panel header, contextual quick actions in the empty state, and the
  persona-wrapped system prompt. The JUPEB tutor keeps its existing chat
  history, RAG and edit-rewind behaviour.
- `HamburgerMenu`: "Ask Kito" dispatches `COMPANION_OPEN_EVENT`; every floating
  tutor listens via `useCompanionOpen`.
- Whiteboard page: dedicated Kito panel (desktop inline, mobile bottom sheet).
- Home due-review: Kito offers "Review due questions" in the JUPEB workspace,
  routing to `/review`; the dashboard "Due Today" tile opens the same queue.

## Keyboard shortcuts (whiteboard)

`P` pen · `H` highlighter · `E` eraser · `L` line · `R` rectangle · `O` ellipse
· `A` arrow · `T` text · `V` pan · `Ctrl/Cmd+Z` undo · `Ctrl/Cmd+Shift+Z` or
`Ctrl/Cmd+Y` redo · `Esc` closes the AI sheet. With the canvas focused, Arrow
keys pan (Shift for a larger step) and `+`/`-` zoom.

## Verification

- `npx vitest run` — 91 files / 709 tests pass (incl. 16 whiteboard model
  tests, 8 canvas-rendering/layer tests, 9 canvas interaction/keyboard tests,
  29 companion/hero/mascot tests, 3 review-semantics tests and 5 due-review
  session tests).
- `npm run typecheck` — clean (`tsc -p tsconfig.app.json --noEmit`).
- `npx vite build` — production bundle builds; service worker precaches 173
  entries.
