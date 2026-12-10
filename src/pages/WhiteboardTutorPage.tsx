import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, History, Plus } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import { useUserStorage } from "@/hooks/useUserStorage";
import { useAttachment } from "@/hooks/useAttachment";
import { streamChat, type AIChatMessage } from "@/lib/ai-service";
import {
  MAX_STROKES_PER_PAGE,
  PHOTO_LESSON_PROMPT,
  WHITEBOARD_STARTERS,
  buildWhiteboardSystemPrompt,
  createSession,
  extractLessonText,
  newMessageId,
  resolveBoard,
  sessionTitleFromPrompt,
  trimSessions,
  type InkColorKey,
  type InkStroke,
  type TutorPhase,
  type WhiteboardMessage,
  type WhiteboardSession,
} from "@/lib/whiteboard-tutor";
import { BoardLauncher } from "@/components/whiteboard/BoardLauncher";
import { HistoryDrawer } from "@/components/whiteboard/HistoryDrawer";
import { LessonBoard } from "@/components/whiteboard/LessonBoard";
import { TranscriptPanel } from "@/components/whiteboard/TranscriptPanel";
import { TutorComposer } from "@/components/whiteboard/TutorComposer";
import { TutorDock } from "@/components/whiteboard/TutorDock";
import type { InkTool } from "@/components/whiteboard/InkLayer";

interface AttachmentPayload {
  base64: string;
  mimeType: string;
  name: string;
}

interface InkHistoryAction {
  kind: "remove" | "restore";
  strokes: InkStroke[];
}

const SUBJECT_KEYS: Record<string, string> = {
  maths: "mathematics",
  math: "mathematics",
};

function subjectKeyFor(label: string | null | undefined): string | undefined {
  if (!label) return undefined;
  const key = label.trim().toLowerCase();
  return SUBJECT_KEYS[key] ?? key;
}

function closeEnoughBoard(a: WhiteboardSession["board"], b: WhiteboardSession["board"]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whiteboard Tutor — its own full-screen workspace. The launcher is the home
 * state, the paper is the lesson, and the dock turns the board into something
 * a student can actually write on. Function lives in lib/whiteboard-tutor; this
 * file is only orchestration and layout.
 */
export default function WhiteboardTutorPage() {
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const { user } = useAuth();
  const { programId, isJambWorkspace } = useExamProgram();

  const storageKey = `whiteboard-tutor-sessions-v1:${programId}`;
  const [sessions, setSessions, { isReady }] = useUserStorage<WhiteboardSession[]>(storageKey, []);

  const [active, setActiveState] = useState<WhiteboardSession | null>(null);
  const activeRef = useRef<WhiteboardSession | null>(null);
  const setActive = useCallback(
    (value: WhiteboardSession | null | ((previous: WhiteboardSession | null) => WhiteboardSession | null)) => {
      setActiveState((previous) => {
        const next = typeof value === "function" ? value(previous) : value;
        activeRef.current = next;
        return next;
      });
    },
    [],
  );

  const [phase, setPhase] = useState<TutorPhase>("idle");
  const [streamError, setStreamError] = useState<string | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [input, setInput] = useState("");
  const [tool, setTool] = useState<InkTool>("pen");
  const [color, setColor] = useState<InkColorKey>("ink");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);
  const [redoDepth, setRedoDepth] = useState(0);

  const { attachment, isProcessing, addAttachment, clearAttachment } = useAttachment();

  const runSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const rawRef = useRef("");
  const drawingTimer = useRef<number | null>(null);
  const undoStackRef = useRef<InkHistoryAction[]>([]);
  const redoStackRef = useRef<InkHistoryAction[]>([]);
  const attachmentCache = useRef<Map<string, AttachmentPayload>>(new Map());

  const busy = phase === "thinking" || phase === "streaming";
  const pageKey = String(pageIndex);
  const pageStrokes = active?.ink[pageKey] ?? [];
  const canUndo = undoDepth > 0;
  const canRedo = redoDepth > 0;

  // Persist the active lesson on a short debounce. Streaming updates reset the
  // timer, so the whole reply lands in storage once instead of once per token.
  useEffect(() => {
    if (!active || !isReady) return;
    const timer = window.setTimeout(() => {
      setSessions((previous) =>
        trimSessions([active, ...previous.filter((session) => session.id !== active.id)]),
      );
    }, 450);
    return () => window.clearTimeout(timer);
  }, [active, isReady, setSessions]);

  // A different page means a different stroke stack.
  useEffect(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    setUndoDepth(0);
    setRedoDepth(0);
  }, [pageKey, active?.id]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (drawingTimer.current) window.clearTimeout(drawingTimer.current);
    };
  }, []);

  const stopDrawingTimer = useCallback(() => {
    if (drawingTimer.current) {
      window.clearTimeout(drawingTimer.current);
      drawingTimer.current = null;
    }
  }, []);

  const patchAssistant = useCallback(
    (sessionId: string, messageId: string, content: string) => {
      setActive((previous) => {
        if (!previous || previous.id !== sessionId) return previous;
        return {
          ...previous,
          messages: previous.messages.map((message) =>
            message.id === messageId ? { ...message, content } : message,
          ),
        };
      });
    },
    [setActive],
  );

  const runTurn = useCallback(
    async (base: WhiteboardSession, prompt: string, payload: AttachmentPayload | null) => {
      const runId = runSeq.current + 1;
      runSeq.current = runId;
      stopDrawingTimer();
      abortRef.current?.abort();

      const controller = new AbortController();
      abortRef.current = controller;
      rawRef.current = "";
      setStreamError(null);
      setPhase("thinking");
      setCollapsed(false);
      setPaletteOpen(false);
      setPageIndex(0);

      const now = Date.now();
      const userMessage: WhiteboardMessage = {
        id: newMessageId(),
        role: "user",
        content: prompt,
        ...(payload ? { attachmentName: payload.name } : {}),
        createdAt: now,
      };
      const assistantMessage: WhiteboardMessage = {
        id: newMessageId(),
        role: "assistant",
        content: "",
        createdAt: now,
      };
      if (payload) attachmentCache.current.set(userMessage.id, payload);

      const titleHint = base.subject ? `${base.subject} lesson` : "Whiteboard lesson";
      const seed: WhiteboardSession = {
        ...base,
        updatedAt: now,
        messages: [...base.messages, userMessage, assistantMessage],
      };
      setActive(seed);

      const history = [...base.messages, userMessage].slice(-10);
      const aiMessages: AIChatMessage[] = history.map((message, index) => {
        const isLast = index === history.length - 1;
        return {
          role: message.role,
          content: message.content,
          ...(isLast && payload ? { attachment: payload } : {}),
        };
      });
      const systemPrompt = buildWhiteboardSystemPrompt({ program: programId, subject: base.subject });
      const retrievalQuery = [prompt, base.subject].filter(Boolean).join(" ").slice(0, 500);

      const finish = (raw: string) => {
        if (runSeq.current !== runId) return;
        const board = raw.trim() ? resolveBoard(raw, titleHint) : null;
        const visible = raw.trim() ? extractLessonText(raw).trim() : "";

        setActive((previous) => {
          if (!previous || previous.id !== seed.id) return previous;
          const sketch = board && !closeEnoughBoard(previous.board, board) ? {} : previous.ink;
          return {
            ...previous,
            board: board ?? previous.board,
            title: previous.board ? previous.title : (board?.title ?? previous.title),
            ink: sketch,
            updatedAt: Date.now(),
            messages: previous.messages.map((message) =>
              message.id === assistantMessage.id ? { ...message, content: visible } : message,
            ),
          };
        });

        if (board) {
          setPhase("drawing");
          drawingTimer.current = window.setTimeout(() => {
            if (runSeq.current === runId) setPhase("ready");
          }, reduceMotion ? 150 : 850);
        } else {
          setPhase("ready");
        }
      };

      try {
        await streamChat(
          systemPrompt,
          aiMessages,
          {
            onDelta: (delta) => {
              if (runSeq.current !== runId) return;
              rawRef.current += delta;
              setPhase("streaming");
              patchAssistant(seed.id, assistantMessage.id, extractLessonText(rawRef.current));
            },
            onDone: () => {
              if (runSeq.current !== runId) return;
              if (abortRef.current === controller) abortRef.current = null;
              finish(rawRef.current);
            },
            onError: (message) => {
              if (runSeq.current !== runId) return;
              if (abortRef.current === controller) abortRef.current = null;
              setStreamError(message);
              setPhase("error");
            },
          },
          undefined,
          subjectKeyFor(base.subject),
          controller.signal,
          retrievalQuery || undefined,
          programId,
        );
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [patchAssistant, programId, reduceMotion, setActive, stopDrawingTimer],
  );

  const startLesson = useCallback(
    (subjectLabel: string | null, prompt: string, payload: AttachmentPayload | null) => {
      const session = createSession({
        title: sessionTitleFromPrompt(prompt, subjectLabel),
        subject: subjectLabel,
        examProgram: programId,
      });
      void runTurn(session, prompt, payload);
    },
    [programId, runTurn],
  );

  const newLesson = useCallback(() => {
    runSeq.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    stopDrawingTimer();
    setActive(null);
    setPhase("idle");
    setStreamError(null);
    setPageIndex(0);
    setInput("");
    setCollapsed(false);
    setPaletteOpen(false);
    setHistoryOpen(false);
    clearAttachment();
  }, [clearAttachment, setActive, stopDrawingTimer]);

  const openSession = useCallback(
    (session: WhiteboardSession) => {
      runSeq.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      stopDrawingTimer();
      setActive({
        ...session,
        messages: [...session.messages],
        ink: { ...session.ink },
      });
      setPhase("ready");
      setStreamError(null);
      setPageIndex(0);
      setHistoryOpen(false);
      setCollapsed(false);
      setPaletteOpen(false);
    },
    [setActive, stopDrawingTimer],
  );

  const deleteSession = useCallback(
    (id: string) => {
      const target = sessions.find((session) => session.id === id);
      if (!target) return;
      setSessions((previous) => previous.filter((session) => session.id !== id));
      if (activeRef.current?.id === id) newLesson();
      toast("Lesson deleted", {
        action: {
          label: "Undo",
          onClick: () => setSessions((previous) => trimSessions([target, ...previous])),
        },
      });
    },
    [newLesson, sessions, setSessions],
  );

  const retry = useCallback(() => {
    const current = activeRef.current;
    if (!current || busy) return;
    const lastUserIndex = current.messages.reduce(
      (last, message, index) => (message.role === "user" ? index : last),
      -1,
    );
    if (lastUserIndex < 0) return;
    const lastUser = current.messages[lastUserIndex];
    const cached = attachmentCache.current.get(lastUser.id) ?? null;
    const base: WhiteboardSession = {
      ...current,
      messages: current.messages.slice(0, lastUserIndex),
    };
    setStreamError(null);
    void runTurn(base, lastUser.content, cached);
  }, [busy, runTurn]);

  const pendingPayload = useCallback((): AttachmentPayload | null => (attachment
    ? { base64: attachment.base64, mimeType: attachment.mimeType, name: attachment.name }
    : null), [attachment]);

  const send = useCallback(
    (subjectOverride: string | null = null) => {
      if (busy || isProcessing) return;
      const text = input.trim();
      const payload = pendingPayload();
      if (!text && !payload) return;
      const prompt = text || PHOTO_LESSON_PROMPT;
      setInput("");
      clearAttachment();
      const current = activeRef.current;
      if (current) void runTurn(current, prompt, payload);
      else startLesson(subjectOverride, prompt, payload);
    },
    [busy, clearAttachment, input, isProcessing, pendingPayload, runTurn, startLesson],
  );

  const recordInkAction = useCallback((action: InkHistoryAction) => {
    undoStackRef.current = [...undoStackRef.current, action].slice(-40);
    redoStackRef.current = [];
    setUndoDepth(undoStackRef.current.length);
    setRedoDepth(0);
  }, []);

  const addStroke = useCallback(
    (stroke: InkStroke) => {
      recordInkAction({ kind: "remove", strokes: [stroke] });
      setActive((previous) => {
        if (!previous) return previous;
        const strokes = [...(previous.ink[pageKey] ?? []), stroke].slice(-MAX_STROKES_PER_PAGE);
        return {
          ...previous,
          updatedAt: Date.now(),
          ink: { ...previous.ink, [pageKey]: strokes },
        };
      });
    },
    [pageKey, recordInkAction, setActive],
  );

  const eraseStrokes = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      const current = activeRef.current?.ink[pageKey] ?? [];
      const removed = current.filter((stroke) => ids.includes(stroke.id));
      if (removed.length) {
        recordInkAction({ kind: "restore", strokes: removed });
      }
      setActive((previous) => {
        if (!previous) return previous;
        return {
          ...previous,
          updatedAt: Date.now(),
          ink: {
            ...previous.ink,
            [pageKey]: (previous.ink[pageKey] ?? []).filter((stroke) => !ids.includes(stroke.id)),
          },
        };
      });
    },
    [pageKey, recordInkAction, setActive],
  );

  const clearInk = useCallback(() => {
    const current = activeRef.current?.ink[pageKey] ?? [];
    if (!current.length) return;
    recordInkAction({ kind: "restore", strokes: current });
    setActive((previous) => {
      if (!previous) return previous;
      return { ...previous, updatedAt: Date.now(), ink: { ...previous.ink, [pageKey]: [] } };
    });
  }, [pageKey, recordInkAction, setActive]);

  const applyInkAction = useCallback(
    (action: InkHistoryAction, direction: "undo" | "redo") => {
      const removing = direction === "undo" ? action.kind === "remove" : action.kind === "restore";
      setActive((previous) => {
        if (!previous) return previous;
        const current = previous.ink[pageKey] ?? [];
        const next = removing
          ? current.filter(
              (stroke) => !action.strokes.some((removed) => removed.id === stroke.id),
            )
          : [...current, ...action.strokes].slice(-MAX_STROKES_PER_PAGE);
        return { ...previous, updatedAt: Date.now(), ink: { ...previous.ink, [pageKey]: next } };
      });
    },
    [pageKey, setActive],
  );

  const undoInk = useCallback(() => {
    const action = undoStackRef.current[undoStackRef.current.length - 1];
    if (!action) return;
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current, action].slice(-40);
    setUndoDepth(undoStackRef.current.length);
    setRedoDepth(redoStackRef.current.length);
    applyInkAction(action, "undo");
  }, [applyInkAction]);

  const redoInk = useCallback(() => {
    const action = redoStackRef.current[redoStackRef.current.length - 1];
    if (!action) return;
    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current, action].slice(-40);
    setUndoDepth(undoStackRef.current.length);
    setRedoDepth(redoStackRef.current.length);
    applyInkAction(action, "redo");
  }, [applyInkAction]);

  const handleToolChange = (next: InkTool) => {
    if (next === tool && (next === "pen" || next === "marker")) {
      setPaletteOpen((open) => !open);
      return;
    }
    setTool(next);
    setPaletteOpen(next === "pen" || next === "marker");
  };

  const handleColorChange = (next: InkColorKey) => {
    setColor(next);
    setPaletteOpen(false);
  };

  const handlePageChange = (page: number) => {
    if (!active?.board) return;
    setPageIndex(Math.max(0, page));
    setCollapsed(false);
  };

  const currentBoard = active?.board ?? null;
  const starters = useMemo(() => WHITEBOARD_STARTERS, []);
  const headerSubject = active?.subject ?? null;

  return (
    <div className="syllabus-glass-page relative flex h-[100dvh] flex-col overflow-hidden">
      <header className="relative z-30 mx-auto flex w-full max-w-3xl items-center gap-2 px-3 pb-1 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={() => navigate(isJambWorkspace ? "/jamb" : "/")}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground/80 transition-colors hover:bg-secondary/70"
          aria-label="Back"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1">
          <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-primary">
            {isJambWorkspace ? "JAMB" : "JUPEB"} · AI tutor
          </p>
          <h1 className="truncate text-[15px] font-bold leading-tight">
            {active?.title ?? "Whiteboard Tutor"}
          </h1>
        </div>

        {headerSubject && (
          <span className="hidden max-w-[92px] truncate rounded-full border border-border/60 bg-card/70 px-2.5 py-1 text-[10px] font-semibold text-muted-foreground sm:block">
            {headerSubject}
          </span>
        )}

        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground/80 transition-colors hover:bg-secondary/70"
          aria-label={
            sessions.length > 0 ? `Lesson history, ${sessions.length} saved` : "Lesson history"
          }
        >
          <History className="h-[19px] w-[19px]" />
          {sessions.length > 0 && (
            <span
              className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[9px] font-bold leading-none text-[hsl(28_60%_12%)]"
              aria-hidden="true"
            >
              {sessions.length}
            </span>
          )}
        </button>
        {active && (
          <button
            type="button"
            onClick={newLesson}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground/80 transition-colors hover:bg-secondary/70"
            aria-label="New lesson"
          >
            <Plus className="h-5 w-5" />
          </button>
        )}
      </header>

      <main className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-2.5 px-3 pb-[max(0.65rem,env(safe-area-inset-bottom))]">
        <div className="relative flex min-h-0 flex-1 flex-col">
          <AnimatePresence mode="wait" initial={false}>
            {active ? (
              <motion.div
                key={`lesson-${active.id}`}
                initial={reduceMotion ? false : { opacity: 0, scale: 0.985 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="flex min-h-0 flex-1 flex-col"
              >
                <LessonBoard
                  lesson={currentBoard}
                  pageIndex={pageIndex}
                  onPageChange={handlePageChange}
                  strokes={pageStrokes}
                  tool={tool}
                  color={color}
                  onAddStroke={addStroke}
                  onErase={eraseStrokes}
                  busy={busy || phase === "drawing"}
                  error={streamError}
                  onRetry={retry}
                />
              </motion.div>
            ) : (
              <motion.div
                key="launcher"
                initial={false}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, y: reduceMotion ? 0 : -6 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="flex min-h-0 flex-1 flex-col overflow-y-auto"
              >
                <BoardLauncher
                  program={programId}
                  sessions={sessions}
                  sessionsReady={isReady}
                  disabled={!user || isProcessing}
                  value={input}
                  onChange={setInput}
                  attachment={attachment}
                  processing={isProcessing}
                  onPickFile={(file) => void addAttachment(file)}
                  onClearAttachment={clearAttachment}
                  onAsk={(subject) => send(subject)}
                  onStart={(subject, prompt) => {
                    const payload = pendingPayload();
                    if (payload) clearAttachment();
                    setInput("");
                    startLesson(subject, prompt, payload);
                  }}
                  onOpenSession={openSession}
                  onOpenHistory={() => setHistoryOpen(true)}
                />
              </motion.div>
            )}
          </AnimatePresence>

          {active && (
            <TutorDock
              tool={tool}
              onToolChange={handleToolChange}
              color={color}
              onColorChange={handleColorChange}
              paletteOpen={paletteOpen}
              canUndo={canUndo}
              onUndo={undoInk}
              canRedo={canRedo}
              onRedo={redoInk}
              canClear={pageStrokes.length > 0}
              onClear={clearInk}
            />
          )}
        </div>

        {active && (
          <TranscriptPanel
            messages={active.messages}
            phase={phase}
            error={streamError}
            collapsed={collapsed}
            onToggle={() => setCollapsed((value) => !value)}
            onStop={() => abortRef.current?.abort()}
            onRetry={retry}
            hasBoard={Boolean(currentBoard)}
          />
        )}

        {active && (
          <TutorComposer
            value={input}
            onChange={setInput}
            onSend={send}
            attachment={attachment}
            processing={isProcessing}
            onPickFile={(file) => void addAttachment(file)}
            onClearAttachment={clearAttachment}
            starters={starters}
            showStarters={!active || active.messages.length === 0}
            onStarter={(starter) => {
              const payload = pendingPayload();
              if (payload) clearAttachment();
              if (active) void runTurn(active, starter, payload);
              else startLesson(null, starter, payload);
            }}
            disabled={!user || busy}
            placeholder={active ? "Ask a follow-up…" : "Ask anything, or pick a subject above…"}
          />
        )}
      </main>

      <HistoryDrawer
        open={historyOpen}
        sessions={sessions}
        onClose={() => setHistoryOpen(false)}
        onOpen={openSession}
        onDelete={deleteSession}
        onNew={newLesson}
      />
    </div>
  );
}
