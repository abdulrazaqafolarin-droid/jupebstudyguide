import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, BookOpen, Flag, History, Plus, Share2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import { useUserStorage } from "@/hooks/useUserStorage";
import { useAttachment } from "@/hooks/useAttachment";
import { streamChat, type AIChatMessage } from "@/lib/ai-service";
import {
  MAX_SOURCES,
  MAX_STROKES_PER_PAGE,
  PHOTO_LESSON_PROMPT,
  WHITEBOARD_STARTERS,
  buildWhiteboardSystemPrompt,
  createSession,
  extractBoardDraft,
  extractLessonText,
  newMessageId,
  normalizeSession,
  parseLessonPlan,
  resolveBoard,
  resolveLessonPlan,
  sessionTitleFromPrompt,
  trimSessions,
  type InkColorKey,
  type InkStroke,
  type BoardStep,
  type LessonPlan,
  type SourceMaterial,
  type TutorMode,
  type TutorPhase,
  type WhiteboardMessage,
  type WhiteboardSession,
} from "@/lib/whiteboard-tutor";
import {
  createSourceMaterial,
  extractMaterial,
  materialKindFor,
  selectSourceContext,
  type MaterialProgress,
} from "@/lib/lesson-materials";
import {
  buildStepNarration,
  narrationTextFromLesson,
  synthesizeNarrationAudio,
} from "@/lib/lesson-narration";
import { parseSharedLesson } from "@/lib/lesson-share";
import { splitCaptionChunks, captionIndexAtProgress } from "@/lib/board-writing";
import { countBoardVisuals } from "@/lib/board-tools";
import { printLesson } from "@/lib/board-export";
import { track } from "@/lib/telemetry";
import { BoardLauncher } from "@/components/whiteboard/BoardLauncher";
import { HistoryDrawer } from "@/components/whiteboard/HistoryDrawer";
import { LessonBoard, type BoardNarrationStatus } from "@/components/whiteboard/LessonBoard";
import { LessonCompleteSheet } from "@/components/whiteboard/LessonCompleteSheet";
import { LessonMaterialsDrawer } from "@/components/whiteboard/LessonMaterialsDrawer";
import { LessonPlanPreview } from "@/components/whiteboard/LessonPlanPreview";
import { LessonSettingsSheet } from "@/components/whiteboard/LessonSettingsSheet";
import { ShareLessonDialog } from "@/components/whiteboard/ShareLessonDialog";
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

interface PlanPreviewState {
  sessionId: string;
  prompt: string;
  subject: string | null;
}

const SUBJECT_KEYS: Record<string, string> = {
  maths: "mathematics",
  math: "mathematics",
};

const MAX_MATERIAL_BYTES = 50 * 1024 * 1024;

function subjectKeyFor(label: string | null | undefined): string | undefined {
  if (!label) return undefined;
  const key = label.trim().toLowerCase();
  return SUBJECT_KEYS[key] ?? key;
}

function closeEnoughBoard(a: WhiteboardSession["board"], b: WhiteboardSession["board"]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "That file could not be read.";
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

  const [mode, setMode] = useState<TutorMode>("notes");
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

  const [planPreview, setPlanPreview] = useState<PlanPreviewState | null>(null);
  const [plan, setPlan] = useState<LessonPlan | null>(null);
  const [planBoardReady, setPlanBoardReady] = useState(false);

  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [materialBusy, setMaterialBusy] = useState(false);
  const [materialProgress, setMaterialProgress] = useState<MaterialProgress | null>(null);
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [pendingSources, setPendingSources] = useState<SourceMaterial[]>([]);

  const [shareOpen, setShareOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [sharedView, setSharedView] = useState(false);

  const [liveAutoPlay, setLiveAutoPlay] = useState(false);
  const [playbackPaused, setPlaybackPaused] = useState(false);
  const [livePlayKey, setLivePlayKey] = useState(0);
  const [revealedTopic, setRevealedTopic] = useState(0);
  const [focusStep, setFocusStep] = useState<{ index: number; nonce: number } | null>(null);

  const [narrationMuted, setNarrationMuted] = useState(false);
  const [narrationStatus, setNarrationStatus] = useState<BoardNarrationStatus>("idle");
  const [narrationProgress, setNarrationProgress] = useState<number | null>(null);
  const [narrationStepIndex, setNarrationStepIndex] = useState<number | null>(null);
  const [narrationCaption, setNarrationCaption] = useState<string | null>(null);
  const [narrationPaused, setNarrationPaused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const narrationActive = narrationStatus !== "idle";

  const { attachment, isProcessing, addAttachment, clearAttachment } = useAttachment();

  const runSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const rawRef = useRef("");
  const drawingTimer = useRef<number | null>(null);
  const undoStackRef = useRef<InkHistoryAction[]>([]);
  const redoStackRef = useRef<InkHistoryAction[]>([]);
  const attachmentCache = useRef<Map<string, AttachmentPayload>>(new Map());
  const narrationAbortRef = useRef<AbortController | null>(null);
  const narrationAudioRef = useRef<HTMLAudioElement | null>(null);
  const narrationUrlRef = useRef<string | null>(null);
  const narratedLessonKeyRef = useRef<string | null>(null);

  const busy = phase === "thinking" || phase === "streaming";
  const pageKey = String(pageIndex);
  const pageStrokes = active?.ink[pageKey] ?? [];
  const canUndo = undoDepth > 0;
  const canRedo = redoDepth > 0;

  // Persist the active lesson on a short debounce. Streaming updates reset the
  // timer, so the whole reply lands in storage once instead of once per token.
  // Shared lessons are read-only and never copied into the viewer's history.
  useEffect(() => {
    if (!active || !isReady || sharedView) return;
    const timer = window.setTimeout(() => {
      setSessions((previous) =>
        trimSessions([active, ...previous.filter((session) => session.id !== active.id)]),
      );
    }, 450);
    return () => window.clearTimeout(timer);
  }, [active, isReady, setSessions, sharedView]);

  // A shared link opens a real, read-only copy of the lesson. The hash is
  // cleared afterwards so the same tab can start a fresh local lesson.
  useEffect(() => {
    if (typeof window === "undefined" || !window.location.hash.includes("share=")) return;
    const shared = parseSharedLesson(window.location.hash);
    if (!shared) {
      toast.error("That lesson link could not be read.");
      return;
    }
    setActive(shared);
    setSharedView(true);
    setPhase("ready");
    setMode(shared.mode);
    setLiveAutoPlay(false);
    setPlaybackPaused(false);
    setPageIndex(0);
    setHistoryOpen(false);
    toast("Shared lesson", { description: `${shared.title} · read only` });
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }, [setActive]);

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

  const stopNarration = useCallback(() => {
    narrationAbortRef.current?.abort();
    narrationAbortRef.current = null;
    if (narrationAudioRef.current) {
      narrationAudioRef.current.pause();
      narrationAudioRef.current.src = "";
      narrationAudioRef.current = null;
    }
    if (narrationUrlRef.current) {
      URL.revokeObjectURL(narrationUrlRef.current);
      narrationUrlRef.current = null;
    }
    setNarrationStatus("idle");
    setNarrationProgress(null);
    setNarrationStepIndex(null);
    setNarrationCaption(null);
    setNarrationPaused(false);
  }, []);

  useEffect(() => () => stopNarration(), [stopNarration]);

  const narrationSpeed = active?.settings?.speed ?? 1;

  useEffect(() => {
    if (narrationAudioRef.current) {
      narrationAudioRef.current.playbackRate = narrationSpeed;
    }
  }, [narrationSpeed]);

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

  const speakNarrationText = useCallback(
    async (text: string, signal: AbortSignal, stepIndex: number | null = null) => {
      if (narrationMuted) return;
      stopNarration();
      const spoken = narrationTextFromLesson(text);
      if (!spoken) return;
      const chunks = splitCaptionChunks(spoken);
      setNarrationStatus("loading");
      setNarrationProgress(0);
      setNarrationStepIndex(stepIndex);
      setNarrationCaption(chunks[0] ?? null);
      setNarrationPaused(false);

      const controller = new AbortController();
      narrationAbortRef.current = controller;
      const relayAbort = () => controller.abort();
      if (signal.aborted) return;
      signal.addEventListener("abort", relayAbort, { once: true });

      try {
        const audio = await synthesizeNarrationAudio({
          text: spoken,
          examProgramId: programId,
          voiceId: activeRef.current?.settings?.voiceId ?? null,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const url = URL.createObjectURL(audio);
        narrationUrlRef.current = url;
        const element = new Audio(url);
        element.playbackRate = narrationSpeed;
        narrationAudioRef.current = element;

        const updateCaption = () => {
          const duration = element.duration;
          const progress =
            Number.isFinite(duration) && duration > 0
              ? Math.min(1, Math.max(0, element.currentTime / duration))
              : 0;
          setNarrationProgress(progress);
          const index = captionIndexAtProgress(progress, chunks.length);
          setNarrationCaption(chunks[index] ?? chunks[chunks.length - 1] ?? null);
        };
        element.addEventListener("loadedmetadata", updateCaption);
        element.addEventListener("timeupdate", updateCaption);

        setNarrationStatus("playing");
        track("whiteboard_narration_started", {
          stepIndex,
          chars: spoken.length,
          speed: narrationSpeed,
        });

        await new Promise<void>((resolve) => {
          const finish = () => {
            element.removeEventListener("ended", finish);
            element.removeEventListener("error", finish);
            resolve();
          };
          element.addEventListener("ended", finish);
          element.addEventListener("error", finish);
          void element.play().catch(() => finish());
        });
        setNarrationProgress(1);
        setNarrationCaption(chunks[chunks.length - 1] ?? null);
      } catch {
        // Narration is best effort; the board must keep teaching.
        if (!controller.signal.aborted) setNarrationStatus("error");
      } finally {
        signal.removeEventListener("abort", relayAbort);
        if (narrationAbortRef.current === controller) narrationAbortRef.current = null;
        stopNarration();
      }
    },
    [narrationMuted, narrationSpeed, programId, stopNarration],
  );

  const handleStepSpoken = useCallback(
    (step: BoardStep, index: number, total: number, signal: AbortSignal) => {
      if (narrationMuted) return Promise.resolve();
      return speakNarrationText(buildStepNarration(step, index, total), signal, index);
    },
    [narrationMuted, speakNarrationText],
  );

  const toggleNarrationPause = useCallback(() => {
    const audio = narrationAudioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => undefined);
      setNarrationPaused(false);
      setNarrationStatus("playing");
    } else {
      audio.pause();
      setNarrationPaused(true);
      setNarrationStatus("paused");
    }
  }, []);

  const changeNarrationSpeed = useCallback(
    (speed: number) => {
      const safe = Math.min(2, Math.max(0.75, speed));
      setActive((previous) =>
        previous
          ? {
              ...previous,
              settings: { ...previous.settings, speed: safe },
              updatedAt: Date.now(),
            }
          : previous,
      );
      track("whiteboard_narration_speed", { speed: safe });
    },
    [setActive],
  );

  const cycleNarrationSpeed = useCallback(() => {
    const speeds = [0.75, 1, 1.25, 1.5, 2];
    const current = activeRef.current?.settings?.speed ?? 1;
    const next = speeds[(speeds.findIndex((speed) => speed >= current - 0.001) + 1) % speeds.length];
    changeNarrationSpeed(next ?? 1);
  }, [changeNarrationSpeed]);

  const toggleVoiceMuted = useCallback(() => {
    setNarrationMuted((value) => !value);
  }, []);

  const togglePlaybackPause = useCallback(() => {
    setPlaybackPaused((value) => !value);
  }, []);

  useEffect(() => {
    if (narrationMuted) stopNarration();
  }, [narrationMuted, stopNarration]);

  useEffect(() => {
    if (playbackPaused) stopNarration();
  }, [playbackPaused, stopNarration]);

  const runTurn = useCallback(
    async (base: WhiteboardSession, prompt: string, payload: AttachmentPayload | null) => {
      const runId = runSeq.current + 1;
      runSeq.current = runId;
      stopDrawingTimer();
      stopNarration();
      abortRef.current?.abort();

      const controller = new AbortController();
      abortRef.current = controller;
      rawRef.current = "";
      setStreamError(null);
      setSharedView(false);
      setPhase("thinking");
      setCollapsed(false);
      setPaletteOpen(false);
      setPageIndex(0);
      setTool("hand");
      setRevealedTopic(0);
      setFocusStep(null);

      // Live lessons reveal step by step; a fresh turn always starts again.
      // Keep the previous board fully visible while the next reply streams and
      // restart the reveal only once the new board is complete.
      setLiveAutoPlay(false);
    setPlaybackPaused(false);
      setRevealedTopic(0);
      setFocusStep(null);
      // The first answer gets a planning pause so the student sees the route
      // before the paper fills in. Follow-ups keep the board in view.
      if (!base.board) {
        setPlanPreview({ sessionId: base.id, prompt, subject: base.subject });
        setPlan(null);
        setPlanBoardReady(false);
      } else {
        setPlanPreview(null);
      }

      const now = Date.now();
      const userMessage: WhiteboardMessage = {
        id: newMessageId(),
        role: "user",
        content: prompt,
        ...(payload ? { attachmentName: payload.name } : {}),
        ...(!payload && base.sources.length ? { sourceName: base.sources[base.sources.length - 1].name } : {}),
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
      const sourceContext = selectSourceContext(base.sources, prompt, 14_000);
      const systemPrompt = buildWhiteboardSystemPrompt({
        program: programId,
        subject: base.subject,
        mode: base.mode,
        sourceContext,
        language: base.settings?.language ?? "en",
        character: base.settings?.character ?? "patient",
        goal: base.settings?.goal ?? "basics",
        density: base.settings?.density ?? "comfortable",
      });
      const retrievalQuery = [prompt, base.subject].filter(Boolean).join(" ").slice(0, 500);

      const finish = (raw: string) => {
        if (runSeq.current !== runId) return;
        const board = raw.trim() ? resolveBoard(raw, titleHint) : null;
        const visible = raw.trim() ? extractLessonText(raw).trim() : "";
        const resolvedPlan = raw.trim() ? resolveLessonPlan(raw, board, titleHint) : null;

        setActive((previous) => {
          if (!previous || previous.id !== seed.id) return previous;
          const boardChanged = Boolean(board && !closeEnoughBoard(previous.board, board));
          const sketch = boardChanged ? {} : previous.ink;
          const counts = boardChanged ? countBoardVisuals(board) : {};
          return {
            ...previous,
            board: board ?? previous.board,
            plan: resolvedPlan ?? previous.plan,
            title: previous.board ? previous.title : (board?.title ?? previous.title),
            ink: sketch,
            // Question ids are stable within a board only; a new board needs a
            // fresh answer sheet or an old q-0 would score the new question.
            answers: boardChanged ? {} : previous.answers,
            answerText: boardChanged ? {} : previous.answerText,
            checkpointState: boardChanged ? {} : previous.checkpointState,
            stats: {
              ...previous.stats,
              turns: (previous.stats?.turns ?? 0) + 1,
              ...(boardChanged
                ? {
                    diagrams: (previous.stats?.diagrams ?? 0) + (counts.diagram ?? 0),
                    graphPlots: (previous.stats?.graphPlots ?? 0) + (counts.graph ?? 0),
                    geometryFigures:
                      (previous.stats?.geometryFigures ?? 0) + (counts.geometry3d ?? 0),
                    tables: (previous.stats?.tables ?? 0) + (counts.table ?? 0),
                    chemistryEquations:
                      (previous.stats?.chemistryEquations ?? 0) + (counts.chemistry ?? 0),
                    simulations:
                      (previous.stats?.simulations ?? 0) +
                      (counts.interactive ?? 0) +
                      (counts.embed ?? 0),
                    annotations: (previous.stats?.annotations ?? 0) + (counts.annotations ?? 0),
                  }
                : {}),
            },
            boardVersion: boardChanged ? (previous.boardVersion ?? 0) + 1 : previous.boardVersion,
            endedAt: undefined,
            updatedAt: Date.now(),
            messages: previous.messages.map((message) =>
              message.id === assistantMessage.id ? { ...message, content: visible } : message,
            ),
          };
        });

        // Hand over from the plan to the paper the moment the reply is whole.
        setPlanPreview(null);
        setPlanBoardReady(false);
        if (base.mode === "live" && board) {
          setLiveAutoPlay(true);
          setPlaybackPaused(false);
          setLivePlayKey((value) => value + 1);
        }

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

              const nextPlan = parseLessonPlan(rawRef.current);
              if (nextPlan) setPlan(nextPlan);
              const draft = extractBoardDraft(rawRef.current);
              if (draft?.steps.length) setPlanBoardReady(true);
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
    [patchAssistant, programId, reduceMotion, setActive, stopDrawingTimer, stopNarration],
  );

  const startLesson = useCallback(
    (
      subjectLabel: string | null,
      prompt: string,
      payload: AttachmentPayload | null,
      chosenMode: TutorMode = mode,
    ) => {
      const base = createSession({
        title: sessionTitleFromPrompt(prompt, subjectLabel),
        subject: subjectLabel,
        examProgram: programId,
        mode: chosenMode,
      });
      const session: WhiteboardSession = pendingSources.length
        ? { ...base, sources: pendingSources }
        : base;
      track("whiteboard_lesson_start", {
        mode: chosenMode,
        program: programId,
        sources: session.sources.length,
        hasAttachment: Boolean(payload),
      });
      setPendingSources([]);
      setMode(chosenMode);
      setSharedView(false);
      void runTurn(session, prompt, payload);
    },
    [mode, pendingSources, programId, runTurn],
  );

  const newLesson = useCallback(() => {
    runSeq.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    stopDrawingTimer();
    stopNarration();
    setActive(null);
    setPhase("idle");
    setStreamError(null);
    setPageIndex(0);
    setInput("");
    setCollapsed(false);
    setPaletteOpen(false);
    setHistoryOpen(false);
    setPlanPreview(null);
    setPlan(null);
    setPlanBoardReady(false);
    setMaterialsOpen(false);
    setMaterialError(null);
    setMaterialProgress(null);
    setPendingSources([]);
    setShareOpen(false);
    setCompleteOpen(false);
    setSharedView(false);
    setLiveAutoPlay(false);
    setPlaybackPaused(false);
    setRevealedTopic(0);
    setFocusStep(null);
    clearAttachment();
  }, [clearAttachment, setActive, stopDrawingTimer, stopNarration]);

  const openSession = useCallback(
    (session: WhiteboardSession) => {
      runSeq.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      stopDrawingTimer();
      stopNarration();
      const normalized = normalizeSession(session);
      setActive({
        ...normalized,
        messages: [...normalized.messages],
        ink: { ...normalized.ink },
        sources: [...normalized.sources],
        answers: { ...normalized.answers },
      });
      setMode(normalized.mode);
      setSharedView(false);
      setPhase("ready");
      setStreamError(null);
      setPageIndex(0);
      setHistoryOpen(false);
      setCollapsed(false);
      setPaletteOpen(false);
      setPlanPreview(null);
      setLiveAutoPlay(false);
    setPlaybackPaused(false);
      setLivePlayKey((value) => value + 1);
      setRevealedTopic(0);
      setFocusStep(null);
    },
    [setActive, stopDrawingTimer, stopNarration],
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
      if (busy || isProcessing || sharedView) return;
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
    [
      busy,
      clearAttachment,
      input,
      isProcessing,
      pendingPayload,
      runTurn,
      sharedView,
      startLesson,
    ],
  );

  const addMaterial = useCallback(
    async (file: File) => {
      const kind = materialKindFor(file);
      if (!kind) {
        toast.error("Use a PDF, DOCX, text file or a clear photo of a page.");
        return;
      }
      if (file.size > MAX_MATERIAL_BYTES) {
        toast.error("That file is larger than 50MB.");
        return;
      }
      setMaterialBusy(true);
      setMaterialError(null);
      setMaterialProgress({ stage: "Preparing your file", pct: 2 });
      if (activeRef.current) setMaterialsOpen(true);
      try {
        const extraction = await extractMaterial(file, setMaterialProgress);
        const source = createSourceMaterial(file, extraction);
        const current = activeRef.current;
        if (current) {
          setActive((previous) => {
            if (!previous) return previous;
            return {
              ...previous,
              updatedAt: Date.now(),
              sources: [
                ...previous.sources.filter(
                  (entry) => entry.id !== source.id && entry.name !== source.name,
                ),
                source,
              ].slice(-MAX_SOURCES),
            };
          });
          toast.success(`${file.name} added to this lesson`, {
            description: "Ask a follow-up or open Lesson materials to review it.",
          });
        } else {
          setPendingSources((previous) =>
            [
              ...previous.filter((entry) => entry.name !== source.name),
              source,
            ].slice(-MAX_SOURCES),
          );
          toast.success(`${file.name} ready`, {
            description: "Start a lesson and the tutor will use it.",
          });
        }
      } catch (error) {
        const message = errorMessage(error);
        setMaterialError(message);
        toast.error(message);
      } finally {
        setMaterialBusy(false);
        setMaterialProgress(null);
      }
    },
    [setActive],
  );

  // Documents become parsed lesson sources; images stay vision attachments.
  const handlePickFile = useCallback(
    (file: File) => {
      const kind = materialKindFor(file);
      if (kind && kind !== "image") {
        void addMaterial(file);
        return;
      }
      void addAttachment(file);
    },
    [addAttachment, addMaterial],
  );

  const removeSource = useCallback(
    (id: string) => {
      setMaterialError(null);
      setPendingSources((previous) => previous.filter((source) => source.id !== id));
      setActive((previous) =>
        previous
          ? {
              ...previous,
              updatedAt: Date.now(),
              sources: previous.sources.filter((source) => source.id !== id),
            }
          : previous,
      );
    },
    [setActive],
  );

  const answerQuestion = useCallback(
    (questionId: string, optionIndex: number) => {
      setActive((previous) =>
        previous
          ? {
              ...previous,
              updatedAt: Date.now(),
              answers: { ...previous.answers, [questionId]: optionIndex },
              checkpointState: { ...previous.checkpointState, [questionId]: "revealed" },
            }
          : previous,
      );
      track("whiteboard_checkpoint_answered", { kind: "multiple_choice" });
    },
    [setActive],
  );

  const answerTextQuestion = useCallback(
    (questionId: string, text: string) => {
      const clean = text.slice(0, 120);
      setActive((previous) =>
        previous
          ? {
              ...previous,
              updatedAt: Date.now(),
              answerText: { ...previous.answerText, [questionId]: clean },
            }
          : previous,
      );
    },
    [setActive],
  );

  const setCheckpointStatus = useCallback(
    (
      questionId: string,
      status: "correct" | "incorrect" | "skipped" | "revealed",
    ) => {
      setActive((previous) => {
        if (!previous) return previous;
        const before = previous.checkpointState?.[questionId];
        const alreadyScored = before === "correct" || before === "incorrect";
        const stats = { ...previous.stats };
        if (!alreadyScored && (status === "correct" || status === "incorrect")) {
          stats.checkpointsAnswered = (stats.checkpointsAnswered ?? 0) + 1;
          if (status === "correct") {
            stats.checkpointsCorrect = (stats.checkpointsCorrect ?? 0) + 1;
          }
        } else if (before === "incorrect" && status === "correct") {
          stats.checkpointsCorrect = (stats.checkpointsCorrect ?? 0) + 1;
        }
        return {
          ...previous,
          checkpointState: { ...previous.checkpointState, [questionId]: status },
          stats,
          updatedAt: Date.now(),
        };
      });
      track("whiteboard_checkpoint_result", { status });
    },
    [setActive],
  );

  const updateLessonSettings = useCallback(
    (patch: Partial<NonNullable<WhiteboardSession["settings"]>>) => {
      setActive((previous) =>
        previous
          ? {
              ...previous,
              settings: { ...previous.settings, ...patch },
              updatedAt: Date.now(),
            }
          : previous,
      );
    },
    [setActive],
  );

  const handleExport = useCallback(() => {
    const current = activeRef.current;
    if (!current?.board) return;
    const opened = printLesson(current);
    if (!opened) {
      toast.error("Allow pop-ups to export the lesson as a PDF.");
      return;
    }
    setActive((previous) =>
      previous
        ? {
            ...previous,
            stats: { ...previous.stats, exports: (previous.stats?.exports ?? 0) + 1 },
          }
        : previous,
    );
    track("whiteboard_lesson_exported", {
      steps: current.board.steps.length,
      mode: current.mode,
    });
  }, [setActive]);

  const askAboutSelection = useCallback(
    (text: string) => {
      const current = activeRef.current;
      if (!current) return;
      if (sharedView) {
        toast("This shared lesson is read-only. Start your own lesson to ask about it.");
        return;
      }
      if (busy) {
        toast("Let the tutor finish this step first.");
        return;
      }
      const clean = text.replace(/\s+/g, " ").trim().slice(0, 600);
      if (!clean) return;
      setCollapsed(false);
      setTool("hand");
      setActive((previous) =>
        previous
          ? {
              ...previous,
              stats: { ...previous.stats, regionAsks: (previous.stats?.regionAsks ?? 0) + 1 },
            }
          : previous,
      );
      track("whiteboard_region_ask", { chars: clean.length });
      void runTurn(current, `Explain this part of the board in more detail, as if I circled it: "${clean}"`, null);
    },
    [busy, runTurn, setActive, sharedView],
  );

  const handleStepRevealed = useCallback((count: number) => {
    setRevealedTopic(Math.max(0, count - 1));
    setActive((previous) =>
      previous
        ? {
            ...previous,
            stats: {
              ...previous.stats,
              stepsRevealed: Math.max(previous.stats?.stepsRevealed ?? 0, count),
            },
          }
        : previous,
    );
    track("whiteboard_step_revealed", { step: count });
  }, [setActive]);

  const handleCheckpointActive = useCallback((active: boolean) => {
    if (active) setTool("hand");
  }, []);

  const endLesson = useCallback(() => {
    const current = activeRef.current;
    if (!current || busy || sharedView) return;
    setActive((previous) =>
      previous
        ? {
            ...previous,
            endedAt: Date.now(),
            updatedAt: Date.now(),
            stats: { ...previous.stats, lastActiveAt: Date.now() },
          }
        : previous,
    );
    setCompleteOpen(true);
    setCollapsed(true);
    setTool("hand");
    track("whiteboard_lesson_completed", {
      steps: current.board?.steps.length ?? 0,
      mode: current.mode,
    });
  }, [busy, setActive, sharedView]);

  const openShare = useCallback(() => {
    if (!activeRef.current) return;
    setCompleteOpen(false);
    setShareOpen(true);
  }, []);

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

  const topics = useMemo(() => {
    if (!active) return [];
    const labels = active.plan?.steps?.length
      ? active.plan.steps
      : (active.board?.steps.map((step) => step.label) ?? []);
    return labels.map((label, index) => ({
      index,
      label,
      body: active.board?.steps[index]?.body ?? "",
    }));
  }, [active]);

  const activeTopicIndex = active?.mode === "live" ? revealedTopic : pageIndex;

  // Notes lessons speak the finished explanation once the board lands.
  useEffect(() => {
    if (!active || sharedView || active.mode !== "notes" || !active.board) return;
    if (phase !== "drawing" && phase !== "ready") return;
    const assistant = [...active.messages]
      .reverse()
      .find((message) => message.role === "assistant" && message.content.trim());
    if (!assistant) return;
    const text = narrationTextFromLesson(extractLessonText(assistant.content));
    if (!text) return;
    const key = `${active.id}:${assistant.id}`;
    if (narratedLessonKeyRef.current === key) return;
    narratedLessonKeyRef.current = key;
    void speakNarrationText(text, new AbortController().signal);
  }, [active, phase, sharedView, speakNarrationText]);

  const jumpToTopic = useCallback((index: number) => {
    const current = activeRef.current;
    if (!current) return;
    setMaterialsOpen(false);
    setCollapsed(false);
    if (current.mode === "live") {
      setFocusStep((previous) => ({ index, nonce: (previous?.nonce ?? 0) + 1 }));
      setRevealedTopic(index);
    } else {
      setPageIndex(Math.max(0, index));
    }
    track("whiteboard_topic_jump", { index, mode: current.mode });
  }, []);

  const lessonReady = Boolean(active && planPreview?.sessionId === active.id);

  return (
    <div className="syllabus-glass-page relative flex h-[100dvh] flex-col overflow-hidden">
      <header className="relative z-30 mx-auto flex w-full max-w-3xl items-center gap-1 px-3 pb-1 pt-[max(0.5rem,env(safe-area-inset-top))] sm:gap-2">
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

        {active && !sharedView && (
          <button
            type="button"
            onClick={() => setMaterialsOpen(true)}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground/80 transition-colors hover:bg-secondary/70"
            aria-label="Lesson materials"
            title="Lesson materials"
          >
            <BookOpen className="h-[18px] w-[18px]" />
          </button>
        )}

        {active && (
          <button
            type="button"
            onClick={openShare}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground/80 transition-colors hover:bg-secondary/70"
            aria-label="Share lesson"
            title="Share lesson"
          >
            <Share2 className="h-[18px] w-[18px]" />
          </button>
        )}

        {active && !sharedView && (
          <button
            type="button"
            onClick={endLesson}
            disabled={busy || Boolean(active.endedAt)}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground/80 transition-colors hover:bg-secondary/70 disabled:opacity-35"
            aria-label={active.endedAt ? "Lesson ended" : "End lesson"}
            title="End lesson"
          >
            <Flag className="h-[18px] w-[18px]" />
          </button>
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
                {lessonReady ? (
                  <LessonPlanPreview
                    prompt={planPreview?.prompt ?? ""}
                    subject={planPreview?.subject ?? active.subject}
                    mode={active.mode}
                    plan={plan}
                    phase={phase}
                    boardReady={planBoardReady}
                    onOpenBoard={() => setPlanPreview(null)}
                    onSkip={() => setPlanPreview(null)}
                  />
                ) : (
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
                    mode={active.mode}
                    answers={active.answers}
                    answerText={active.answerText}
                    checkpointState={active.checkpointState}
                    onAnswer={answerQuestion}
                    onAnswerText={answerTextQuestion}
                    onCheckpointStatus={setCheckpointStatus}
                    onAskSelection={askAboutSelection}
                    autoPlay={active.mode === "live" && liveAutoPlay}
                    playbackPaused={playbackPaused}
                    onTogglePlaybackPause={togglePlaybackPause}
                    playKey={`${active.id}:${livePlayKey}`}
                    focusStep={focusStep}
                    onStepRevealed={handleStepRevealed}
                    onCheckpointActive={handleCheckpointActive}
                    onStepSpoken={handleStepSpoken}
                    voiceMuted={narrationMuted}
                    onToggleVoiceMuted={toggleVoiceMuted}
                    narrationProgress={narrationProgress}
                    narrationStepIndex={narrationStepIndex}
                    narrationStatus={narrationStatus}
                    narrationCaption={narrationCaption}
                    narrationSpeed={narrationSpeed}
                    narrationPaused={narrationPaused}
                    onNarrationSpeed={cycleNarrationSpeed}
                    onToggleNarrationPause={toggleNarrationPause}
                    onStopNarration={stopNarration}
                    onExport={handleExport}
                    onOpenSettings={sharedView ? undefined : () => setSettingsOpen(true)}
                    compact={active.settings?.density === "compact"}
                  />
                )}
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
                  disabled={!user || isProcessing || materialBusy}
                  value={input}
                  onChange={setInput}
                  attachment={attachment}
                  processing={isProcessing || materialBusy}
                  onPickFile={handlePickFile}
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
                  mode={mode}
                  onModeChange={setMode}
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
            onStop={() => {
              abortRef.current?.abort();
              stopNarration();
            }}
            onRetry={retry}
            hasBoard={Boolean(currentBoard)}
            narrationActive={narrationActive}
            onStopNarration={stopNarration}
          />
        )}

        {active && sharedView && (
          <div className="glass-card flex items-center gap-2.5 rounded-2xl border-border/60 px-3 py-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold leading-tight">Shared lesson · read only</p>
              <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                Start your own lesson to ask questions and write on the board.
              </p>
            </div>
            <button
              type="button"
              onClick={newLesson}
              className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-foreground transition-transform active:scale-[0.98]"
            >
              Start my own
            </button>
          </div>
        )}

        {active && !sharedView && (
          <TutorComposer
            value={input}
            onChange={setInput}
            onSend={send}
            attachment={attachment}
            processing={isProcessing}
            onPickFile={handlePickFile}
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

      <LessonMaterialsDrawer
        open={materialsOpen && Boolean(active) && !sharedView}
        onClose={() => setMaterialsOpen(false)}
        topics={topics}
        activeTopicIndex={activeTopicIndex}
        onJumpToTopic={jumpToTopic}
        sources={active?.sources ?? []}
        onAddMaterial={(file) => void addMaterial(file)}
        onRemoveSource={removeSource}
        busy={materialBusy}
        progress={materialProgress}
        error={materialError}
      />

      <ShareLessonDialog open={shareOpen} onOpenChange={setShareOpen} session={active} />

      {active && !sharedView && (
        <LessonSettingsSheet
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          settings={active.settings ?? {}}
          onChange={updateLessonSettings}
          voiceMuted={narrationMuted}
          onToggleVoice={toggleVoiceMuted}
          narrationSpeed={narrationSpeed}
          onSpeedChange={changeNarrationSpeed}
          disabled={busy}
        />
      )}

      <LessonCompleteSheet
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        session={active}
        onShare={openShare}
        onNewLesson={() => {
          setCompleteOpen(false);
          newLesson();
        }}
        onReopen={() => {
          setCompleteOpen(false);
          setCollapsed(false);
        }}
      />
    </div>
  );
}
