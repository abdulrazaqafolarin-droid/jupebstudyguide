import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, BookOpen, Flag, History, PersonStanding, Plus, Share2, Target } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import { useUserStorage } from "@/hooks/useUserStorage";
import { useAttachment } from "@/hooks/useAttachment";
import { streamChat, type AIChatMessage } from "@/lib/ai-service";
import { fitAttachmentsForTransport } from "@/lib/ai-attachments";
import { useWhiteboardCloud } from "@/hooks/useWhiteboardCloud";
import { buildWhiteboardMasterySnapshot } from "@/lib/whiteboard-mastery";
import {
  MAX_SOURCES,
  MAX_STROKES_PER_PAGE,
  MATERIAL_LESSON_PROMPT,
  PHOTO_LESSON_PROMPT,
  WHITEBOARD_STARTERS,
  buildWhiteboardSystemPrompt,
  createSession,
  extractBoardDraft,
  extractCompleteLessonText,
  extractLessonText,
  isWhiteboardReplyComplete,
  isBoardPrefix,
  mergeGroundingReferences,
  newMessageId,
  normalizeSession,
  parseLessonPlan,
  sanitizeWhiteboardHistory,
  repairWhiteboardReply,
  resolveBoardTurn,
  resolveLessonPlan,
  sessionTitleFromPrompt,
  trimSessions,
  type BoardLesson,
  type BoardQuestion,
  type BoardStep,
  type InkColorKey,
  type InkStroke,
  type LessonConfidence,
  type LessonPlan,
  type SourceMaterial,
  type TutorMode,
  type TutorPhase,
  type WhiteboardMessage,
  type WhiteboardSession,
  type WhiteboardTurnContext,
  type WhiteboardTurnIntent,
} from "@/lib/whiteboard-tutor";
import {
  buildContinueLessonPrompt,
  buildLearnerMemoryBlock,
  emptyWhiteboardLearnerMemory,
  normalizeWhiteboardLearnerMemory,
  recordWhiteboardCheckpoint,
  rememberWhiteboardLesson,
  type WhiteboardLearnerMemory,
} from "@/lib/whiteboard-learner-memory";
import {
  buildSubjectFocusPrompt,
  normalizeSubjectFocus,
  type WhiteboardSubjectFocus,
} from "@/lib/whiteboard-subject-focus";
import {
  focusItemShortLabel,
  resolveWhiteboardFocusProgress,
} from "@/lib/whiteboard-focus-progress";
import {
  adaptStartPromptForVerifiedQuestions,
  loadVerifiedWhiteboardQuestions,
  type WhiteboardPastQuestion,
} from "@/lib/whiteboard-past-questions";
import {
  MAX_TUTOR_PDF_SOURCE_BYTES,
  buildSourceExcerpt,
  createPdfSourceMaterial,
  createSourceMaterial,
  extractMaterial,
  materialKindFor,
  preparePdfForTutor,
  selectSourceContext,
  type ExtractedMaterial,
  type MaterialProgress,
} from "@/lib/lesson-materials";
import {
  buildBoardTranscript,
  buildStepNarration,
  buildStepNarrationPlan,
  captionTextFromNarration,
  extractCallSpeechSentences,
  highlightStepNarration,
  narrationCacheKey,
  narrationTextFromLesson,
  spokenTranscriptFromLesson,
  splitNarrationSpeechChunks,
  synthesizeNarrationWithRetry,
} from "@/lib/lesson-narration";
import { parseSharedLesson } from "@/lib/lesson-share";
import { splitCaptionChunks, captionIndexForChunks } from "@/lib/board-writing";
import { countBoardVisuals } from "@/lib/board-tools";
import { printLesson } from "@/lib/board-export";
import { track } from "@/lib/telemetry";
import { attachSpeechPlayback, detachSpeechPlayback, prepareSpeechEnvelope } from "@/lib/speech-audio-sync";
import type { VoiceCallState } from "@/lib/voice-call";
import { BoardLauncher } from "@/components/whiteboard/BoardLauncher";
import { HistoryDrawer } from "@/components/whiteboard/HistoryDrawer";
import { LessonBoard, type BoardNarrationStatus } from "@/components/whiteboard/LessonBoard";
import { LessonCompleteSheet } from "@/components/whiteboard/LessonCompleteSheet";
import { LessonMaterialsDrawer } from "@/components/whiteboard/LessonMaterialsDrawer";
import { LessonPlanPreview } from "@/components/whiteboard/LessonPlanPreview";
import { LessonSettingsSheet } from "@/components/whiteboard/LessonSettingsSheet";
import { ShareLessonDialog } from "@/components/whiteboard/ShareLessonDialog";
import { TranscriptPanel } from "@/components/whiteboard/TranscriptPanel";
import { TutorAvatarOverlay } from "@/components/whiteboard/TutorAvatarOverlay";
import { TutorComposer } from "@/components/whiteboard/TutorComposer";
import { TutorDock } from "@/components/whiteboard/TutorDock";
import type { InkTool } from "@/components/whiteboard/InkLayer";

interface AttachmentPayload {
  base64: string;
  mimeType: string;
  name: string;
}

interface TurnAttachments {
  attachment: AttachmentPayload | null;
  /** Direct PDF materials that belong to the lesson for this turn. */
  materials: AttachmentPayload[];
  /** Intent/options for this turn, so Retry advances the same focus item. */
  options?: TurnOptions;
}

interface PlanPreviewState {
  sessionId: string;
  prompt: string;
  subject: string | null;
}

interface TurnOptions {
  intent?: WhiteboardTurnIntent;
  selectionText?: string | null;
  checkpointFocus?: { questionId: string; correct: boolean } | null;
  focusStepIndex?: number | null;
  /** Continuous voice-call turn: speak sentence-by-sentence while streaming. */
  voiceCall?: boolean;
}

function uniqueAttachments(candidates: Array<AttachmentPayload | null | undefined>): AttachmentPayload[] {
  const seen = new Set<string>();
  const output: AttachmentPayload[] = [];
  for (const candidate of candidates) {
    if (!candidate?.base64) continue;
    const key = candidate.base64;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(candidate);
  }
  return output;
}

/** One silent retry keeps a stream that dropped or exhausted its budget recoverable. */
const MAX_WHITEBOARD_ATTEMPTS = 2;
const WHITEBOARD_RETRY_ADDENDUM = "\n\nRETRY: cut off before finishing. Keep the board concise and close every tag including </lesson> completely.";

const SUBJECT_KEYS: Record<string, string> = {
  maths: "mathematics",
  math: "mathematics",
};

const MAX_MATERIAL_BYTES = 50 * 1024 * 1024;
/** Bounded wait for background PDF text so text-only fallbacks can read it. */
const PDF_TEXT_FALLBACK_WAIT_MS = 3_000;

function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), ms);
    promise.then((value) => finish(value), () => finish(null));
  });
}

function subjectKeyFor(label: string | null | undefined): string | undefined {
  if (!label) return undefined;
  const key = label.trim().toLowerCase();
  return SUBJECT_KEYS[key] ?? key;
}

function closeEnoughBoard(a: WhiteboardSession["board"], b: WhiteboardSession["board"]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function preservedQuestionIds(
  baseBoard: BoardLesson | null | undefined,
  nextBoard: BoardLesson | null | undefined,
): Set<string> {
  const ids = new Set<string>();
  if (!baseBoard || !nextBoard) return ids;
  for (const question of nextBoard.questions ?? []) {
    const previous = baseBoard.questions?.find((entry) => entry.id === question.id);
    if (
      previous &&
      previous.prompt === question.prompt &&
      previous.correctIndex === question.correctIndex &&
      previous.kind === question.kind &&
      previous.options.join("|") === question.options.join("|") &&
      (previous.acceptedAnswers ?? []).join("|") === (question.acceptedAnswers ?? []).join("|")
    ) {
      ids.add(question.id);
    }
  }
  return ids;
}

function keepEntries<T>(record: Record<string, T> | undefined, ids: Set<string>): Record<string, T> {
  const output: Record<string, T> = {};
  for (const [key, value] of Object.entries(record ?? {})) {
    if (ids.has(key)) output[key] = value;
  }
  return output;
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
  const studentName = useMemo(() => {
    const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
    const candidate = [meta.display_name, meta.full_name, meta.name].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    );
    if (!candidate) return null;
    return candidate.replace(/\s+/g, " ").trim().slice(0, 40);
  }, [user]);

  const storageKey = `whiteboard-tutor-sessions-v1:${programId}`;
  const [sessions, setSessions, { isReady }] = useUserStorage<WhiteboardSession[]>(storageKey, []);

  const learnerStorageKey = `whiteboard-learner-memory-v1:${programId}`;
  const defaultLearnerMemory = useRef(emptyWhiteboardLearnerMemory()).current;
  const [learnerMemory, setLearnerMemory] = useUserStorage<WhiteboardLearnerMemory>(
    learnerStorageKey,
    defaultLearnerMemory,
  );
  const learnerMemoryRef = useRef(learnerMemory);
  learnerMemoryRef.current = normalizeWhiteboardLearnerMemory(learnerMemory);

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
  const [setupConfidence, setSetupConfidence] = useState<LessonConfidence>("new");
  const [setupPriorKnowledge, setSetupPriorKnowledge] = useState("");
  const [setupDiagnostic, setSetupDiagnostic] = useState(true);
  const [phase, setPhase] = useState<TutorPhase>("idle");
  const [streamError, setStreamError] = useState<string | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [input, setInput] = useState("");
  const [tool, setTool] = useState<InkTool>("hand");
  const [color] = useState<InkColorKey>("ink");
  const [collapsed, setCollapsed] = useState(false);
  const [avatarVisible, setAvatarVisible] = useState(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem("whiteboard:avatar") !== "0";
    } catch {
      return true;
    }
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [followNonce, setFollowNonce] = useState(0);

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
  const {
    markDeleted: markCloudSessionDeleted,
    restoreDeleted: restoreCloudSession,
    recoverSession: recoverCloudSession,
  } = useWhiteboardCloud({
    userId: user?.id,
    programId,
    sessions,
    setSessions,
    storageReady: isReady,
    sharedView,
  });

  const [liveAutoPlay, setLiveAutoPlay] = useState(false);
  const [playbackPaused, setPlaybackPaused] = useState(false);
  const [livePlayKey, setLivePlayKey] = useState(0);
  const [liveStartRevealed, setLiveStartRevealed] = useState(1);
  const [revealedTopic, setRevealedTopic] = useState(0);
  const [revealedCount, setRevealedCount] = useState(0);
  const [checkpointActive, setCheckpointActive] = useState(false);
  const [focusStep, setFocusStep] = useState<{ index: number; nonce: number } | null>(null);

  const [narrationMuted, setNarrationMuted] = useState(false);
  const [narrationStatus, setNarrationStatus] = useState<BoardNarrationStatus>("idle");
  const [voiceCallState, setVoiceCallState] = useState<VoiceCallState>("idle");
  const [narrationProgress, setNarrationProgress] = useState<number | null>(null);
  const [narrationStepIndex, setNarrationStepIndex] = useState<number | null>(null);
  const [narrationCaption, setNarrationCaption] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const narrationActive = narrationStatus !== "idle";

  const { attachment, isProcessing, addAttachment, adoptAttachment, clearAttachment } = useAttachment();

  const runSeq = useRef(0);
  const startLessonSeq = useRef(0);
  const startLessonAbortRef = useRef<AbortController | null>(null);
  const startLessonLoadingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const rawRef = useRef("");
  const draftSignatureRef = useRef("");
  const planSignatureRef = useRef("");
  const lastLessonTextRef = useRef("");
  const drawingTimer = useRef<number | null>(null);
  const attachmentCache = useRef<Map<string, TurnAttachments>>(new Map());
  /** Prepared PDFs stay in memory for the whole lesson, including follow-ups. */
  const materialAttachmentsRef = useRef<Map<string, AttachmentPayload>>(new Map());
  const pdfExtractionRef = useRef<Map<string, Promise<ExtractedMaterial>>>(new Map());
  const materialJobRef = useRef(0);
  const narrationAbortRef = useRef<AbortController | null>(null);
  const callSpeechAbortRef = useRef<AbortController | null>(null);
  const callTimingRef = useRef<{
    startedAt: number;
    firstSentenceQueuedAt: number;
    firstAudioStartedAt: number;
    firstBoardAt: number;
  } | null>(null);
  const narrationAudioRef = useRef<HTMLAudioElement | null>(null);
  const narrationFrameRef = useRef<number | null>(null);
  const narrationBlockedRef = useRef(false);
  const playbackPausedRef = useRef(false);
  const voiceHoldRef = useRef(false);
  const revealedCountRef = useRef(0);
  const pageIndexRef = useRef(0);
  /** Assistant messages whose <lesson> text should be spoken as a single answer. */
  const answerNarrationIdsRef = useRef<Set<string>>(new Set());
  const narratedLessonKeyRef = useRef<string | null>(null);
  const narrationStatusRef = useRef<BoardNarrationStatus>("idle");
  // Solvely's tutor never falls silent between beats: the next segment is
  // already buffered when the current one ends. This cache holds synthesised
  // beats (newest kept, capped) and the pre-buffer warms upcoming steps while
  // the tutor is still speaking.
  const narrationCacheRef = useRef<Map<string, { url: string; blob: Blob }>>(new Map());
  const narrationBeatRef = useRef<{
    key: string;
    done: (() => void) | null;
    promise: Promise<void> | null;
  } | null>(null);
  // Beats already spoken this page visit, so a re-run of the board effect
  // (continue past a checkpoint, focus a topic) never repeats the tutor.
  const narrationCompletedRef = useRef<Set<string>>(new Set());
  const prefetchInFlightRef = useRef<Map<string, { promise: Promise<Blob>; controller: AbortController }>>(new Map());
  // A beat that already failed for this turn is not requested again when the
  // board advances: otherwise a device that cannot decode or store the audio
  // would re-fetch every earlier step and burn the student's AI quota.
  const narrationFailedRef = useRef<Set<string>>(new Set());
  const clearPrefetch = useCallback(() => {
    for (const entry of prefetchInFlightRef.current.values()) entry.controller.abort();
    prefetchInFlightRef.current.clear();
    narrationFailedRef.current.clear();
  }, []);

  const busy = phase === "thinking" || phase === "streaming";
  const completionMastery = useMemo(() => {
    if (!active || !completeOpen) return null;
    return buildWhiteboardMasterySnapshot({
      userId: user?.id,
      program: programId,
      subject: active.subject,
      learnerMemory,
      session: active,
      now: Date.now(),
    });
  }, [active, completeOpen, learnerMemory, programId, user?.id]);
  const pageKey = String(pageIndex);
  const pageStrokes = active?.ink[pageKey] ?? [];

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
    setLiveStartRevealed(1);
    setPageIndex(0);
    pageIndexRef.current = 0;
    revealedCountRef.current = 0;
    setRevealedCount(0);
    setCheckpointActive(false);
    setHistoryOpen(false);
    toast("Shared lesson", { description: `${shared.title} · read only` });
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }, [setActive]);

  useEffect(() => {
    return () => {
      startLessonSeq.current += 1;
      startLessonAbortRef.current?.abort();
      startLessonAbortRef.current = null;
      abortRef.current?.abort();
      if (drawingTimer.current) window.clearTimeout(drawingTimer.current);
    };
  }, []);

  const applyNarrationStatus = useCallback((status: BoardNarrationStatus) => {
    narrationStatusRef.current = status;
    setNarrationStatus(status);
  }, []);

  const applyNarrationBlocked = useCallback((blocked: boolean) => {
    narrationBlockedRef.current = blocked;
  }, []);

  const stopNarration = useCallback(() => {
    // Resolve any pending beat first so the board never waits on a dead promise.
    if (narrationBeatRef.current?.done) narrationBeatRef.current.done();
    narrationBeatRef.current = null;
    if (narrationFrameRef.current != null) {
      if (typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(narrationFrameRef.current);
      }
      narrationFrameRef.current = null;
    }
    narrationAbortRef.current?.abort();
    narrationAbortRef.current = null;
    if (narrationAudioRef.current) {
      detachSpeechPlayback(narrationAudioRef.current);
      narrationAudioRef.current.pause();
      narrationAudioRef.current.src = "";
      narrationAudioRef.current = null;
    }
    applyNarrationBlocked(false);
    applyNarrationStatus("idle");
    setNarrationProgress(null);
    setNarrationStepIndex(null);
    setNarrationCaption(null);
  }, [applyNarrationBlocked, applyNarrationStatus]);

  const stopCallSpeech = useCallback(() => {
    const controller = callSpeechAbortRef.current;
    callSpeechAbortRef.current = null;
    controller?.abort();
    stopNarration();
  }, [stopNarration]);

  useEffect(() => () => stopCallSpeech(), [stopCallSpeech]);

  // Cached blob URLs live for the page's lifetime; revoke them on unmount.
  useEffect(
    () => () => {
      clearPrefetch();
      for (const entry of narrationCacheRef.current.values()) URL.revokeObjectURL(entry.url);
      narrationCacheRef.current.clear();
    },
    [clearPrefetch],
  );

  const narrationSpeed = active?.settings?.speed ?? 1;

  useEffect(() => {
    if (narrationAudioRef.current) {
      narrationAudioRef.current.playbackRate = narrationSpeed;
    }
  }, [narrationSpeed]);

  const storeNarration = useCallback((key: string, blob: Blob): string => {
    const cache = narrationCacheRef.current;
    const existing = cache.get(key);
    if (existing) return existing.url;
    const url = URL.createObjectURL(blob);
    // Decode the synthesised waveform while it is buffered so lip sync is
    // ready before the first audible sample. Decoding failure is harmless:
    // the avatar simply rests its mouth while the audio still plays.
    void prepareSpeechEnvelope(blob);
    while (cache.size >= 24) {
      // Never revoke the URL currently loaded in the audio element or the
      // beat being handed to it; evict the oldest other entry instead.
      const protectedKey = narrationBeatRef.current?.key;
      const playingUrl = narrationAudioRef.current?.src;
      let evicted = false;
      for (const [candidateKey, candidate] of cache) {
        if (candidateKey === key || candidateKey === protectedKey || candidate.url === playingUrl) continue;
        cache.delete(candidateKey);
        URL.revokeObjectURL(candidate.url);
        evicted = true;
        break;
      }
      if (!evicted) break;
    }
    cache.set(key, { url, blob });
    return url;
  }, []);

  /**
   * One single-flight synthesis per beat. Prefetch and playback share this map
   * so a beat is never requested twice when the board starts speaking before
   * the pre-buffer effect has run.
   */
  const startNarrationFetch = useCallback(
    (
      cacheKey: string,
      text: string,
      latency?: "low" | "balanced" | "normal",
    ) => {
      const existing = prefetchInFlightRef.current.get(cacheKey);
      if (existing) return existing;
      const controller = new AbortController();
      const promise = synthesizeNarrationWithRetry({
        text,
        examProgramId: programId,
        voiceId: activeRef.current?.settings?.voiceId ?? null,
        ...(latency ? { latency } : {}),
        signal: controller.signal,
      })
        .then((blob) => {
          storeNarration(cacheKey, blob);
          return blob;
        })
        .catch((error) => {
          if (!controller.signal.aborted) narrationFailedRef.current.add(cacheKey);
          throw error;
        })
        .finally(() => {
          if (prefetchInFlightRef.current.get(cacheKey)?.controller === controller) {
            prefetchInFlightRef.current.delete(cacheKey);
          }
        });
      const entry = { promise, controller };
      prefetchInFlightRef.current.set(cacheKey, entry);
      void promise.catch(() => undefined);
      return entry;
    },
    [programId, storeNarration],
  );

  /**
   * The voice for one beat. The audio element is kept across pauses (so resume
   * continues mid-word) and the next beat is usually already cached, which is
   * what removes the silence between steps.
   */
  const playNarration = useCallback(
    async (
      text: string,
      cacheKey: string,
      stepIndex: number | null,
      signal: AbortSignal,
      options?: { latency?: "low" | "balanced" | "normal" },
    ) => {
      if (narrationMuted) return;
      const spoken = narrationTextFromLesson(text);
      if (!spoken) return;
      if (narrationFailedRef.current.has(cacheKey)) return;

      // Resuming the beat that is already loaded (pause/resume or unlock path):
      // continue the element exactly where it stopped, and hand the board the
      // SAME completion promise so it waits for the voice instead of skipping on.
      const beat = narrationBeatRef.current;
      const element = narrationAudioRef.current;
      if (beat?.key === cacheKey && beat.promise && element) {
        if (narrationBlockedRef.current) {
          // Still waiting for a tap; retrying play() from an effect would fail
          // silently and look like a second block.
          await beat.promise;
          return;
        }
        applyNarrationStatus("playing");
        if (element.paused) {
          try {
            const resume = element.play();
            if (resume && typeof resume.catch === "function") {
              void resume.catch((error) => {
                if (error instanceof Error && error.name === "NotAllowedError") {
                  applyNarrationBlocked(true);
                  applyNarrationStatus("blocked");
                }
              });
            }
          } catch {
            // Best effort: the beat promise still settles on stop.
          }
        }
        await beat.promise;
        return;
      }
      // Already spoken this visit (e.g. continuing past its checkpoint):
      // never repeat the tutor for the same beat.
      if (narrationCompletedRef.current.has(cacheKey)) return;

      stopNarration();
      const chunks = splitCaptionChunks(captionTextFromNarration(spoken));
      const speechChunks = splitNarrationSpeechChunks(spoken);
      if (!speechChunks.length) return;
      const chunkKeyAt = (index: number) =>
        speechChunks.length > 1 ? `${cacheKey}~${index}` : cacheKey;
      const chunkOffsets: number[] = [];
      let totalSpeechChars = 0;
      for (const chunk of speechChunks) {
        chunkOffsets.push(totalSpeechChars);
        totalSpeechChars += chunk.length;
      }
      const speechChars = Math.max(1, totalSpeechChars);
      applyNarrationStatus("loading");
      setNarrationProgress(0);
      setNarrationStepIndex(stepIndex);
      setNarrationCaption(chunks[0] ?? null);

      const controller = new AbortController();
      narrationAbortRef.current = controller;
      const relayAbort = () => controller.abort();
      if (signal.aborted) return;
      signal.addEventListener("abort", relayAbort, { once: true });

      let beatDone: (() => void) | null = null;
      let stopCurrentChunk: (() => void) | null = null;
      let lastAudio: HTMLAudioElement | null = null;
      const loadSpeechChunk = async (index: number) => {
        const key = chunkKeyAt(index);
        const cached = narrationCacheRef.current.get(key);
        if (cached) return { key, url: cached.url, blob: cached.blob };
        if (narrationFailedRef.current.has(key)) {
          throw new Error("Narration synthesis failed.");
        }
        if (index > 0) applyNarrationStatus("loading");
        // Single-flight with pre-buffering: if a prefetch for this exact chunk
        // is already in flight, wait for it instead of synthesizing twice.
        const entry = startNarrationFetch(key, speechChunks[index], options?.latency);
        const abortEntry = () => entry.controller.abort();
        if (controller.signal.aborted) {
          abortEntry();
          throw new Error("Narration stopped.");
        }
        controller.signal.addEventListener("abort", abortEntry, { once: true });
        let blob: Blob | null = null;
        try {
          blob = await entry.promise;
        } catch {
          blob = null;
        } finally {
          controller.signal.removeEventListener("abort", abortEntry);
        }
        if (controller.signal.aborted) throw new Error("Narration stopped.");
        if (!blob) throw new Error("Narration synthesis failed.");
        const stored = narrationCacheRef.current.get(key);
        return {
          key,
          url: stored?.url ?? storeNarration(key, blob),
          blob: stored?.blob ?? blob,
        };
      };
      const prefetchSpeechChunk = (index: number) => {
        if (index >= speechChunks.length) return;
        const key = chunkKeyAt(index);
        if (
          narrationCacheRef.current.has(key) ||
          prefetchInFlightRef.current.has(key) ||
          narrationFailedRef.current.has(key)
        ) {
          return;
        }
        startNarrationFetch(key, speechChunks[index], options?.latency);
      };

      try {
        const firstChunk = await loadSpeechChunk(0);
        if (controller.signal.aborted) return;
        const beatPromise = new Promise<void>((resolve) => {
          beatDone = resolve;
        });
        narrationBeatRef.current = {
          key: cacheKey,
          done: () => {
            stopCurrentChunk?.();
            beatDone?.();
          },
          promise: beatPromise,
        };
        prefetchSpeechChunk(1);

        for (let chunkIndex = 0; chunkIndex < speechChunks.length; chunkIndex += 1) {
          if (
            controller.signal.aborted ||
            narrationBeatRef.current?.promise !== beatPromise
          ) {
            return;
          }
          const loaded = chunkIndex === 0 ? firstChunk : await loadSpeechChunk(chunkIndex);
          if (
            controller.signal.aborted ||
            narrationBeatRef.current?.promise !== beatPromise
          ) {
            return;
          }
          const audio = new Audio(loaded.url);
          audio.playbackRate = narrationSpeed;
          narrationAudioRef.current = audio;
          lastAudio = audio;
          attachSpeechPlayback(audio, loaded.blob);
          prefetchSpeechChunk(chunkIndex + 1);

          const updateCaption = () => {
            const duration = audio.duration;
            const localProgress =
              Number.isFinite(duration) && duration > 0
                ? Math.min(1, Math.max(0, audio.currentTime / duration))
                : 0;
            const progress = Math.min(
              1,
              Math.max(
                0,
                (chunkOffsets[chunkIndex] +
                  localProgress * speechChunks[chunkIndex].length) /
                  speechChars,
              ),
            );
            setNarrationProgress(progress);
            const index = captionIndexForChunks(progress, chunks);
            setNarrationCaption(chunks[index] ?? chunks[chunks.length - 1] ?? null);
          };
          audio.addEventListener("loadedmetadata", updateCaption);
          audio.addEventListener("timeupdate", updateCaption);

          let frameId: number | null = null;
          let frameStopped = false;
          let lastFramePaint = 0;
          const stopFrame = () => {
            frameStopped = true;
            if (frameId != null) {
              if (typeof window.cancelAnimationFrame === "function") {
                window.cancelAnimationFrame(frameId);
              }
              if (narrationFrameRef.current === frameId) narrationFrameRef.current = null;
              frameId = null;
            }
          };
          function scheduleFrame() {
            if (frameStopped || frameId != null || typeof window.requestAnimationFrame !== "function") {
              return;
            }
            frameId = window.requestAnimationFrame(tickFrame);
            narrationFrameRef.current = frameId;
          }
          function tickFrame(now: number) {
            frameId = null;
            if (frameStopped) return;
            // Paused or waiting on an autoplay unlock: stop the frame clock and
            // let the audio "play" event start it again on resume.
            if (audio.paused || audio.ended) return;
            if (now - lastFramePaint >= 100) {
              lastFramePaint = now;
              updateCaption();
            }
            scheduleFrame();
          }

          let chunkDone: (() => void) | null = null;
          const chunkPromise = new Promise<void>((resolve) => {
            chunkDone = resolve;
          });
          let chunkFinished = false;
          const finishChunk = () => {
            if (chunkFinished) return;
            chunkFinished = true;
            stopFrame();
            detachSpeechPlayback(audio);
            audio.removeEventListener("ended", handleEnded);
            audio.removeEventListener("error", finishChunk);
            audio.removeEventListener("play", scheduleFrame);
            audio.removeEventListener("playing", scheduleFrame);
            applyNarrationBlocked(false);
            // Between chunks the finished element must not be mistaken for a
            // paused current chunk that Resume could play from the start.
            if (chunkIndex + 1 < speechChunks.length) {
              audio.pause();
              audio.src = "";
              if (narrationAudioRef.current === audio) narrationAudioRef.current = null;
            }
            if (stopCurrentChunk === finishChunk) stopCurrentChunk = null;
            chunkDone?.();
          };
          function handleEnded() {
            if (chunkIndex + 1 < speechChunks.length) updateCaption();
            finishChunk();
          }
          stopCurrentChunk = finishChunk;
          audio.addEventListener("ended", handleEnded);
          audio.addEventListener("error", finishChunk);
          audio.addEventListener("play", scheduleFrame);
          audio.addEventListener("playing", scheduleFrame);
          scheduleFrame();

          const handlePlayFailure = (error: unknown) => {
            if (error instanceof Error && error.name === "NotAllowedError") {
              // Mobile browsers refuse audio that starts without a tap. Hold
              // the beat here so the board never runs ahead of a silent
              // tutor; the "Turn on sound" control resumes this element.
              applyNarrationBlocked(true);
              applyNarrationStatus("blocked");
              track("whiteboard_voice_blocked", { stepIndex });
              return;
            }
            finishChunk();
          };

          const startAudio = () => {
            const timing = callTimingRef.current;
            const markCallAudioStarted = () => {
              // A delayed play() resolution from an older call must never stamp
              // the current turn's first-audio telemetry.
              if (!timing || callTimingRef.current !== timing) return;
              if (!timing.firstAudioStartedAt && cacheKey.includes(":call:")) {
                timing.firstAudioStartedAt = Date.now();
                track("whiteboard_call_first_audio", {
                  ms: timing.firstAudioStartedAt - timing.startedAt,
                });
              }
            };
            try {
              const promise = audio.play();
              scheduleFrame();
              if (promise && typeof promise.then === "function") {
                void promise.then(markCallAudioStarted).catch(handlePlayFailure);
              } else {
                markCallAudioStarted();
              }
            } catch (error) {
              handlePlayFailure(error);
            }
          };

          if (playbackPausedRef.current) {
            // The student paused while this beat was still synthesising. Keep
            // the audio at zero so resuming starts from the top instead of
            // speaking over a paused lesson.
            audio.pause();
            applyNarrationStatus("paused");
          } else {
            applyNarrationStatus("playing");
            if (chunkIndex === 0) {
              track("whiteboard_narration_started", {
                stepIndex,
                chars: spoken.length,
                speed: narrationSpeed,
              });
            }
            startAudio();
          }

          await chunkPromise;
          if (stopCurrentChunk === finishChunk) stopCurrentChunk = null;
          if (
            controller.signal.aborted ||
            narrationBeatRef.current?.promise !== beatPromise
          ) {
            return;
          }
        }

        // A stop or a jump supersedes this beat; never let a finished beat
        // paint over the caption of the one that replaced it.
        if (narrationBeatRef.current?.key !== cacheKey) return;
        if (narrationBeatRef.current?.promise === beatPromise) {
          beatDone?.();
          narrationBeatRef.current = { key: cacheKey, done: null, promise: beatPromise };
        }
        narrationCompletedRef.current.add(cacheKey);
        setNarrationProgress(1);
        setNarrationCaption(chunks[chunks.length - 1] ?? null);
        // Give the next (usually cached) beat a moment to take over before
        // settling the bar, so the voice reads as one continuous lesson.
        window.setTimeout(() => {
          if (narrationBeatRef.current?.key !== cacheKey) return;
          narrationBeatRef.current = null;
          if (lastAudio && narrationAudioRef.current === lastAudio) {
            detachSpeechPlayback(lastAudio);
            lastAudio.pause();
            lastAudio.src = "";
            narrationAudioRef.current = null;
          }
          applyNarrationBlocked(false);
          applyNarrationStatus("idle");
          setNarrationProgress(null);
          setNarrationStepIndex(null);
          setNarrationCaption(null);
        }, 700);
      } catch {
        // Superseded by a newer beat: leave its caption and status alone.
        if (narrationAbortRef.current !== controller) return;
        if (!controller.signal.aborted) narrationFailedRef.current.add(cacheKey);
        if (narrationFrameRef.current != null) {
          if (typeof window.cancelAnimationFrame === "function") {
            window.cancelAnimationFrame(narrationFrameRef.current);
          }
          narrationFrameRef.current = null;
        }
        // Narration is best effort; the board must keep teaching. Settle the
        // bar away so the caption never sits over the same text twice.
        if (narrationAudioRef.current) {
          detachSpeechPlayback(narrationAudioRef.current);
          narrationAudioRef.current.pause();
          narrationAudioRef.current.src = "";
          narrationAudioRef.current = null;
        }
        narrationBeatRef.current = null;
        applyNarrationBlocked(false);
        applyNarrationStatus("idle");
        setNarrationProgress(null);
        setNarrationStepIndex(null);
        setNarrationCaption(null);
        if (!controller.signal.aborted) {
          track("whiteboard_narration_failed", { stepIndex, chars: spoken.length });
        }
      } finally {
        signal.removeEventListener("abort", relayAbort);
        if (narrationAbortRef.current === controller) narrationAbortRef.current = null;
      }
    },
    [
      applyNarrationBlocked,
      applyNarrationStatus,
      narrationMuted,
      narrationSpeed,
      startNarrationFetch,
      stopNarration,
      storeNarration,
    ],
  );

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

  /**
   * Fill the paper from the live stream: every step object the model finishes
   * is drawn immediately instead of waiting for the closing </board> tag and
   * the whole lesson text. The final parse in finish() stays authoritative.
   */
  const applyBoardDraft = useCallback(
    (sessionId: string, draft: BoardLesson) => {
      setActive((previous) => {
        if (!previous || previous.id !== sessionId) return previous;
        return {
          ...previous,
          board: draft,
          title: previous.board ? previous.title : (draft.title || previous.title),
        };
      });
    },
    [setActive],
  );

  const handleStepSpoken = useCallback(
    (step: BoardStep, index: number, total: number) => {
      if (narrationMuted || sharedView) return Promise.resolve();
      const text = buildStepNarration(step, index, total);
      const key = narrationCacheKey([activeRef.current?.id ?? "", livePlayKey, index, text]);
      return playNarration(text, key, index, new AbortController().signal);
    },
    [livePlayKey, narrationMuted, playNarration, sharedView],
  );

  const togglePlaybackPause = useCallback(() => {
    setPlaybackPaused((value) => !value);
  }, []);

  const resumeBlockedNarration = useCallback(() => {
    const audio = narrationAudioRef.current;
    if (!audio) {
      applyNarrationBlocked(false);
      return;
    }
    const markPlaying = () => {
      applyNarrationBlocked(false);
      if (narrationBeatRef.current) applyNarrationStatus("playing");
      track("whiteboard_voice_unlocked", {});
    };
    try {
      const promise = audio.play();
      if (promise && typeof promise.then === "function") {
        void promise.then(markPlaying).catch(() => {
          applyNarrationStatus("blocked");
        });
      } else {
        markPlaying();
      }
    } catch {
      // Still blocked; keep the prompt up.
    }
  }, [applyNarrationBlocked, applyNarrationStatus]);

  const stopNarrationFromUi = useCallback(() => {
    const wasLive = activeRef.current?.mode === "live" && narrationStatusRef.current !== "idle";
    stopCallSpeech();
    // In a live lesson "Stop" means "stop talking" — the board should keep
    // teaching at writing pace instead of the next step starting to speak.
    if (wasLive) setNarrationMuted(true);
  }, [stopCallSpeech]);

  // Starting a call-style voice turn is a barge-in: pause the tutor's current
  // beat (and live reveal) immediately so the mic never records the tutor.
  // Cancelling resumes exactly where it paused; sending starts a fresh turn
  // through runTurn, which clears the pause itself.
  const holdLessonForVoice = useCallback(() => {
    if (voiceHoldRef.current || playbackPausedRef.current) return;
    const status = narrationStatusRef.current;
    const boardSteps = activeRef.current?.board?.steps.length ?? 0;
    const livePlaying =
      activeRef.current?.mode === "live" &&
      liveAutoPlay &&
      boardSteps > 0 &&
      revealedCountRef.current < boardSteps;
    if (status !== "loading" && status !== "playing" && !livePlaying) return;
    voiceHoldRef.current = true;
    playbackPausedRef.current = true;
    setPlaybackPaused(true);
    const audio = narrationAudioRef.current;
    if (audio && !audio.paused) audio.pause();
    if (status === "playing") applyNarrationStatus("paused");
  }, [applyNarrationStatus, liveAutoPlay]);

  const releaseLessonVoiceHold = useCallback(() => {
    if (!voiceHoldRef.current) return;
    voiceHoldRef.current = false;
    playbackPausedRef.current = false;
    setPlaybackPaused(false);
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

  useEffect(() => {
    if (narrationMuted) {
      stopCallSpeech();
      clearPrefetch();
    }
  }, [clearPrefetch, narrationMuted, stopCallSpeech]);

  // Lesson pause freezes the tutor in place: the voice stops at the current
  // word (position preserved, captions stay up) and the chalk freezes. Resume
  // continues all three — voice, reveal and pacing — from the same point.
  useEffect(() => {
    playbackPausedRef.current = playbackPaused;
    const audio = narrationAudioRef.current;
    if (playbackPaused) {
      if (audio && !audio.paused) audio.pause();
      if (narrationStatusRef.current === "playing") applyNarrationStatus("paused");
      return;
    }
    if (
      audio &&
      audio.paused &&
      !narrationBlockedRef.current &&
      (narrationStatusRef.current === "paused" || narrationStatusRef.current === "blocked")
    ) {
      try {
        const promise = audio.play();
        if (promise && typeof promise.then === "function") {
          void promise
            .then(() => {
              applyNarrationBlocked(false);
              if (narrationStatusRef.current === "paused") applyNarrationStatus("playing");
            })
            .catch((error) => {
              if (error instanceof Error && error.name === "NotAllowedError") {
                applyNarrationBlocked(true);
                applyNarrationStatus("blocked");
              }
            });
        } else if (narrationStatusRef.current === "paused") {
          applyNarrationStatus("playing");
        }
      } catch (error) {
        if (error instanceof Error && error.name === "NotAllowedError") {
          applyNarrationBlocked(true);
          applyNarrationStatus("blocked");
        }
      }
    }
  }, [applyNarrationBlocked, applyNarrationStatus, playbackPaused]);

  useEffect(() => {
    pageIndexRef.current = pageIndex;
  }, [pageIndex]);

  // Pre-buffer the current and upcoming beats so the voice flows from one step
  // into the next without a synthesis gap. Skipped while paused or muted.
  const prefetchNarrationBeat = useCallback(
    (step: BoardStep, index: number, total: number, turnKey: number) => {
      if (narrationMuted || sharedView) return;
      const text = buildStepNarration(step, index, total);
      const key = narrationCacheKey([activeRef.current?.id ?? "", turnKey, index, text]);
      const speechChunks = splitNarrationSpeechChunks(narrationTextFromLesson(text));
      const firstChunk = speechChunks[0];
      if (!firstChunk) return;
      // Playback keys multi-chunk speech with a ~index suffix; warm the exact
      // first chunk key it will ask for so a long step is never double-sent.
      const fetchKey = speechChunks.length > 1 ? `${key}~0` : key;
      if (
        narrationCacheRef.current.has(fetchKey) ||
        prefetchInFlightRef.current.has(fetchKey) ||
        narrationFailedRef.current.has(fetchKey)
      ) {
        return;
      }
      startNarrationFetch(fetchKey, firstChunk);
    },
    [narrationMuted, sharedView, startNarrationFetch],
  );

  useEffect(() => {
    if (!active || sharedView || active.mode !== "live" || !active.board) return;
    if (!liveAutoPlay || narrationMuted || playbackPaused) return;
    const steps = active.board.steps;
    if (!steps.length) return;
    const current = Math.min(steps.length - 1, Math.max(0, revealedTopic));
    for (let index = current; index < Math.min(steps.length, current + 3); index += 1) {
      prefetchNarrationBeat(steps[index], index, steps.length, livePlayKey);
    }
  }, [
    active,
    liveAutoPlay,
    livePlayKey,
    narrationMuted,
    playbackPaused,
    prefetchNarrationBeat,
    revealedTopic,
    sharedView,
  ]);

  const runTurn = useCallback(
    async (
      base: WhiteboardSession,
      prompt: string,
      payload: AttachmentPayload | null,
      materialsOverride?: AttachmentPayload[],
      turnOptions?: TurnOptions,
    ) => {
      const runId = runSeq.current + 1;
      runSeq.current = runId;
      const turnStartedAt = Date.now();
      const voiceCall = turnOptions?.voiceCall === true;
      let firstDeltaAt = 0;
      let firstBoardAt = 0;
      callTimingRef.current = voiceCall
        ? {
            startedAt: turnStartedAt,
            firstSentenceQueuedAt: 0,
            firstAudioStartedAt: 0,
            firstBoardAt: 0,
          }
        : null;
      // Capture how much of the board the student had seen before this turn:
      // the model gets it as grounded state and appended steps resume from it.
      const previousRevealedCount = base.mode === "live" ? revealedCountRef.current : 0;
      const previousPageIndex = pageIndexRef.current;
      const previousStepCount = base.board?.steps.length ?? 0;
      const turnIntent: WhiteboardTurnIntent =
        turnOptions?.intent ?? (base.board ? "follow_up" : "lesson");
      const focusAdvancing =
        turnIntent === "continue" || (turnIntent === "lesson" && !base.board);
      const focusProgress = resolveWhiteboardFocusProgress(
        {
          syllabusTopics: base.settings?.syllabusTopics,
          pastQuestionYears: base.settings?.pastQuestionYears,
          verifiedQuestions: base.settings?.pastQuestionQueue,
        },
        base.settings?.focusCompleted,
        { advancing: focusAdvancing, hasBoard: Boolean(base.board?.steps.length) },
      );
      stopDrawingTimer();
      stopCallSpeech();
      clearPrefetch();
      abortRef.current?.abort();

      rawRef.current = "";
      draftSignatureRef.current = "";
      planSignatureRef.current = "";
      lastLessonTextRef.current = "";
      setStreamError(null);
      setSharedView(false);
      setPhase("thinking");
      // A follow-up on a board that is already open should write straight onto
      // the paper. Only the first turn of a lesson opens the transcript, so the
      // student can follow the plan and the streamed explanation.
      if (!base.board) {
        setCollapsed(false);
        setPageIndex(0);
        pageIndexRef.current = 0;
      }
      setTool("hand");
      setFocusStep(null);

      // Live lessons reveal step by step; a fresh turn keeps the previous board
      // fully visible while the next reply streams and restarts the reveal only
      // once the new board (or appended steps) is complete.
      setLiveAutoPlay(false);
      setPlaybackPaused(false);
      setRevealedTopic(0);
      revealedCountRef.current = 0;
      setRevealedCount(0);
      setCheckpointActive(false);
      setLiveStartRevealed(1);
      // The first answer gets a planning pause so the student sees the route
      // before the paper fills in. Follow-ups keep the board in view.
      if (!base.board) {
        setPlanPreview({ sessionId: base.id, prompt, subject: base.subject });
        setPlan(null);
        setPlanBoardReady(false);
      } else {
        setPlanPreview(null);
      }

      // PDFs travel inline, but some providers only accept text. If the PDF's
      // text extraction is still finishing, give it a short bounded moment and
      // include the readable text as source context for those fallbacks.
      let promptSources = base.sources;
      let hydratedBase = base;
      const pendingPdfSources = base.sources.filter(
        (source) =>
          source.kind === "pdf" &&
          !source.text?.trim() &&
          pdfExtractionRef.current.has(source.id),
      );
      if (pendingPdfSources.length) {
        const resolved = await Promise.all(
          pendingPdfSources.map(async (source) => {
            const pending = pdfExtractionRef.current.get(source.id);
            if (!pending) return null;
            const extraction = await settleWithin(pending, PDF_TEXT_FALLBACK_WAIT_MS);
            return extraction?.text.trim() ? { id: source.id, extraction } : null;
          }),
        );
        if (runSeq.current !== runId) return;
        const extracted = new Map<string, ExtractedMaterial>();
        for (const entry of resolved) {
          if (entry) extracted.set(entry.id, entry.extraction);
        }
        if (extracted.size) {
          promptSources = base.sources.map((source) => {
            const extraction = extracted.get(source.id);
            if (!extraction) return source;
            return {
              ...source,
              text: extraction.text.slice(0, 500_000),
              pages: extraction.pages ?? source.pages,
              charCount: extraction.charCount,
              excerpt: buildSourceExcerpt(extraction.text),
              truncated: source.truncated || extraction.truncated,
            };
          });
          // Persist the hydrated text with the lesson too, so follow-ups and
          // reloads keep the PDF readable even after the in-memory map clears.
          hydratedBase = { ...base, sources: promptSources };
        }
      }

      const now = Date.now();
      const materialAttachments = materialsOverride
        ?? hydratedBase.sources
          .map((source) => materialAttachmentsRef.current.get(source.id))
          .filter((entry): entry is AttachmentPayload => Boolean(entry));
      const allAttachments = fitAttachmentsForTransport(
        uniqueAttachments([payload, ...materialAttachments]),
      ).accepted;
      const userMessage: WhiteboardMessage = {
        id: newMessageId(),
        role: "user",
        content: prompt,
        ...(payload ? { attachmentName: payload.name } : {}),
        ...(!payload && (materialAttachments.length || hydratedBase.sources.length)
          ? { sourceName: materialAttachments[materialAttachments.length - 1]?.name ?? hydratedBase.sources[hydratedBase.sources.length - 1].name }
          : {}),
        createdAt: now,
      };
      const assistantMessage: WhiteboardMessage = {
        id: newMessageId(),
        role: "assistant",
        content: "",
        createdAt: now,
      };
      attachmentCache.current.set(userMessage.id, {
        attachment: payload,
        materials: materialAttachments,
        options: turnOptions ? { ...turnOptions } : undefined,
      });

      const titleHint = base.subject ? `${base.subject} lesson` : "Whiteboard lesson";
      const seed: WhiteboardSession = {
        ...hydratedBase,
        updatedAt: now,
        messages: [...hydratedBase.messages, userMessage, assistantMessage],
      };
      setActive(seed);
      // Persist the pending local snapshot immediately so a crash mid-stream
      // leaves a retryable user turn behind instead of losing the prompt.
      if (!sharedView) {
        setSessions((previous) =>
          trimSessions([seed, ...previous.filter((session) => session.id !== seed.id)]),
        );
      }

      const history = sanitizeWhiteboardHistory(base.messages)
        .concat(userMessage)
        .slice(-6);
      while (history[0]?.role === "assistant") history.shift();
      const aiMessages: AIChatMessage[] = history.map((message, index) => {
        const isLast = index === history.length - 1;
        return {
          role: message.role,
          content: message.content,
          ...(isLast && allAttachments.length ? { attachments: allAttachments } : {}),
        };
      });
      const sourceContext = selectSourceContext(promptSources, prompt, 14_000);
      const focusStepIndex =
        turnOptions?.focusStepIndex ??
        (base.mode === "notes"
          ? previousPageIndex
          : previousRevealedCount > 0
            ? Math.min(previousRevealedCount - 1, Math.max(0, previousStepCount - 1))
            : null);
      const turnContext: WhiteboardTurnContext = {
        board: base.board,
        mode: base.mode,
        answers: base.answers,
        answerText: base.answerText,
        checkpointState: base.checkpointState,
        revealedCount:
          base.mode === "live"
            ? Math.min(previousStepCount, Math.max(previousRevealedCount, base.board ? 1 : 0))
            : undefined,
        focusStepIndex,
        selectionText: turnOptions?.selectionText ?? null,
        checkpointFocus: turnOptions?.checkpointFocus ?? null,
        intent: turnIntent,
      };

      const failTurn = (message: string) => {
        stopDrawingTimer();
        stopCallSpeech();
        clearPrefetch();
        setLiveAutoPlay(false);
        setPlaybackPaused(false);
        setPlanPreview(null);
        setPlanBoardReady(false);
        setStreamError(message);
        setPhase("error");
        setActive((previous) => {
          if (!previous || previous.id !== seed.id) return previous;
          return {
            ...previous,
            board: base.board ?? null,
            plan: base.plan ?? null,
            title: base.title,
            ink: base.ink,
            answers: base.answers,
            answerText: base.answerText,
            checkpointState: base.checkpointState,
            stats: base.stats,
            boardVersion: base.boardVersion,
            endedAt: base.endedAt,
            updatedAt: Date.now(),
            messages: [...base.messages, userMessage],
          };
        });
      };

      const masterySnapshot = buildWhiteboardMasterySnapshot({
        userId: user?.id,
        program: programId,
        subject: base.subject,
        learnerMemory: learnerMemoryRef.current,
        session: base,
        now,
      });
      let systemPrompt: string;
      try {
        systemPrompt = buildWhiteboardSystemPrompt({
          program: programId,
          subject: base.subject,
          mode: base.mode,
          sourceContext,
          language: base.settings?.language ?? "en",
          character: base.settings?.character ?? "patient",
          goal: base.settings?.goal ?? "basics",
          density: base.settings?.density ?? "comfortable",
          context: turnContext,
          studentName,
          learnerContext: buildLearnerMemoryBlock(learnerMemoryRef.current),
          masteryContext: masterySnapshot.promptContext || null,
          confidence: base.settings?.confidence ?? null,
          priorKnowledge: base.settings?.priorKnowledge ?? null,
          diagnostic: base.settings?.diagnostic ?? true,
          syllabusTopics: base.settings?.syllabusTopics ?? null,
          pastQuestionYears: base.settings?.pastQuestionYears ?? null,
          pastQuestionQueue: base.settings?.pastQuestionQueue ?? null,
          focusCompleted: base.settings?.focusCompleted ?? null,
          voiceCall,
        });
      } catch (error) {
        // Crashed sessions or odd legacy context must never leave the composer
        // stuck on "thinking". Fall back to the durable board contract alone.
        console.warn("[whiteboard] full prompt build failed; using compact context", error);
        try {
          systemPrompt = buildWhiteboardSystemPrompt({
            program: programId,
            subject: base.subject,
            mode: base.mode,
            language: base.settings?.language ?? "en",
            character: base.settings?.character ?? "patient",
            goal: base.settings?.goal ?? "basics",
            density: base.settings?.density ?? "comfortable",
            context: turnContext,
            studentName,
            confidence: base.settings?.confidence ?? null,
            priorKnowledge: base.settings?.priorKnowledge ?? null,
            diagnostic: base.settings?.diagnostic ?? true,
            syllabusTopics: base.settings?.syllabusTopics ?? null,
            pastQuestionYears: base.settings?.pastQuestionYears ?? null,
            pastQuestionQueue: base.settings?.pastQuestionQueue ?? null,
            focusCompleted: base.settings?.focusCompleted ?? null,
            voiceCall,
          });
        } catch (fallbackError) {
          console.warn("[whiteboard] prompt build failed", fallbackError);
          failTurn("The tutor couldn't prepare that reply. Tap Retry and I'll try again.");
          return;
        }
      }
      const retrievalQuery = [prompt, base.subject].filter(Boolean).join(" ").slice(0, 500);

      let retryRequested = false;
      const finish = (raw: string, attempt: number, aborted: boolean) => {
        if (runSeq.current !== runId) return;
        const repairedRaw = repairWhiteboardReply(raw);
        // A reply that never closed its <lesson> block was cut off (or ran out
        // of output budget). Never draw a partial board, narrate it or offer
        // "Keep teaching" on top of a broken turn; retry once concisely, then
        // restore the board we had.
        if (!isWhiteboardReplyComplete(repairedRaw)) {
          if (!aborted && attempt + 1 < MAX_WHITEBOARD_ATTEMPTS) {
            retryRequested = true;
            return;
          }
          track("whiteboard_turn_timing", {
            mode: base.mode,
            followUp: Boolean(base.board),
            intent: turnIntent,
            boardOp: "keep",
            addedSteps: 0,
            preservedBoard: Boolean(base.board),
            boardReused: Boolean(base.board),
            incomplete: true,
            attempts: attempt + 1,
            firstDeltaMs: firstDeltaAt ? firstDeltaAt - turnStartedAt : null,
            boardMs: firstBoardAt ? firstBoardAt - turnStartedAt : null,
            totalMs: Date.now() - turnStartedAt,
          });
          failTurn(
            raw.trim()
              ? "The tutor's reply was cut off before the explanation finished, so I didn't put a half-drawn board on screen. Tap Retry and I'll try again."
              : "The tutor came back empty that time. Tap Retry and I'll try the lesson again.",
          );
          return;
        }
        const resolved = resolveBoardTurn(repairedRaw, titleHint, base.board);
        const board = resolved.board;
        const visible = extractCompleteLessonText(repairedRaw).trim();
        const resolvedPlan = resolveLessonPlan(repairedRaw, board, titleHint);
        const boardChanged = Boolean(board && !closeEnoughBoard(base.board, board));
        const preserved = Boolean(board && base.board && resolved.preservedSteps);
        const nextStepCount = board?.steps.length ?? 0;
        const addedSteps = preserved
          ? Math.max(0, nextStepCount - previousStepCount)
          : boardChanged
            ? nextStepCount
            : 0;
        const keptQuestions = preservedQuestionIds(base.board, board);
        const keepQuestionState = Boolean(boardChanged && preserved);
        // Appended steps resume the live reveal at the first new step. A kept
        // board has nothing new to write, so the <lesson> answer is spoken as a
        // single reply instead of silently skipping the tutor's voice.
        const liveKeptBoard =
          base.mode === "live" && Boolean(board) && Boolean(base.board) && addedSteps === 0;
        const liveResume =
          base.mode === "live" && Boolean(board) && Boolean(base.board) && preserved && addedSteps > 0;
        if (liveKeptBoard && visible && !voiceCall) {
          answerNarrationIdsRef.current.add(assistantMessage.id);
        }
        // In live lessons the transcript is the exact spoken script for the
        // steps this turn teaches, not the separate <lesson> summary. A kept
        // board has no new steps, so its <lesson> answer is cleaned into the
        // single spoken reply and shown word-for-word in the transcript.
        const liveTranscriptStart = preserved ? previousStepCount : 0;
        const liveSpokenBoard = base.mode === "live" && Boolean(board) && !liveKeptBoard;
        const liveBoardTranscript =
          liveSpokenBoard && board
            ? buildBoardTranscript(board.steps, liveTranscriptStart, board.steps.length)
            : "";
        const liveAnswerTranscript =
          liveKeptBoard && visible ? spokenTranscriptFromLesson(visible) : "";
        const finalMessageContent = liveSpokenBoard
          ? liveBoardTranscript || visible
          : liveKeptBoard
            ? liveAnswerTranscript || visible
            : visible;
        const finalMessageSpoken =
          Boolean(finalMessageContent) &&
          (Boolean(liveBoardTranscript) || Boolean(liveKeptBoard && liveAnswerTranscript));
        const liveStepLabels =
          liveBoardTranscript && board
            ? board.steps
                .slice(liveTranscriptStart)
                .map((step, index) => step.label?.trim() || `Step ${liveTranscriptStart + index + 1}`)
            : [];
        const finalMessageMeta = finalMessageSpoken
          ? {
              spokenTranscript: true as const,
              ...(liveBoardTranscript
                ? {
                    narrationStartStep: liveTranscriptStart,
                    ...(liveStepLabels.length ? { narrationStepLabels: liveStepLabels } : {}),
                  }
                : {}),
            }
          : {};

        if (voiceCall) {
          // The call already streamed this reply through sentence-level TTS.
          // Notes/kept-board post-finish playback must never repeat it; a live
          // board with new steps hands the voice over to its step narration.
          narratedLessonKeyRef.current = `${seed.id}:${assistantMessage.id}`;
          if (liveSpokenBoard) stopCallSpeech();
        }

        setActive((previous) => {
          if (!previous || previous.id !== seed.id) return previous;
          // Compare with the board at the start of the turn: the live draft
          // already replaced previous.board while streaming, but ink, answers
          // and stats must reset only when the finished board really changed.
          const sketch = boardChanged && !preserved ? {} : previous.ink;
          const counts =
            boardChanged && board
              ? countBoardVisuals(
                  preserved
                    ? { ...board, steps: board.steps.slice(previousStepCount) }
                    : board,
                )
              : {};
          return {
            ...previous,
            board: board ?? previous.board,
            plan: resolvedPlan ?? previous.plan,
            title: base.board ? previous.title : (board?.title ?? previous.title),
            ink: sketch,
            // Question ids are stable within a board only. Appending keeps the
            // old ids (new questions get fresh ids), so old answers survive; a
            // brand-new board starts with a fresh answer sheet.
            answers:
              boardChanged && !preserved
                ? {}
                : keepQuestionState
                  ? keepEntries(previous.answers, keptQuestions)
                  : previous.answers,
            answerText:
              boardChanged && !preserved
                ? {}
                : keepQuestionState
                  ? keepEntries(previous.answerText, keptQuestions)
                  : previous.answerText,
            checkpointState:
              boardChanged && !preserved
                ? {}
                : keepQuestionState
                  ? keepEntries(previous.checkpointState, keptQuestions)
                  : previous.checkpointState,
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
            boardVersion:
              boardChanged && !preserved
                ? (previous.boardVersion ?? 0) + 1
                : previous.boardVersion,
            settings:
              focusProgress.canAdvance && resolved.op === "replace"
                ? {
                    ...(previous.settings ?? {}),
                    focusCompleted: focusProgress.afterAdvance,
                  }
                : previous.settings,
            endedAt: undefined,
            updatedAt: Date.now(),
            messages: previous.messages.map((message) =>
              message.id === assistantMessage.id
                ? { ...message, content: finalMessageContent, ...finalMessageMeta }
                : message,
            ),
          };
        });

        // Hand over from the plan to the paper the moment the reply is whole.
        setPlanPreview(null);
        setPlanBoardReady(false);
        track("whiteboard_turn_timing", {
          mode: base.mode,
          followUp: Boolean(base.board),
          intent: turnIntent,
          boardOp: resolved.op,
          addedSteps,
          preservedBoard: preserved,
          boardReused: Boolean(board) && !boardChanged,
          voiceCall,
          firstDeltaMs: firstDeltaAt ? firstDeltaAt - turnStartedAt : null,
          boardMs: firstBoardAt ? firstBoardAt - turnStartedAt : null,
          totalMs: Date.now() - turnStartedAt,
        });
        if (voiceCall) {
          const callTiming = callTimingRef.current;
          track("whiteboard_call_timing", {
            mode: base.mode,
            followUp: Boolean(base.board),
            intent: turnIntent,
            attempt: attempt + 1,
            firstDeltaMs: firstDeltaAt ? firstDeltaAt - turnStartedAt : null,
            firstSentenceQueuedMs: callTiming?.firstSentenceQueuedAt
              ? callTiming.firstSentenceQueuedAt - turnStartedAt
              : null,
            firstAudioMs: callTiming?.firstAudioStartedAt
              ? callTiming.firstAudioStartedAt - turnStartedAt
              : null,
            firstBoardMs: firstBoardAt ? firstBoardAt - turnStartedAt : null,
            completeMs: Date.now() - turnStartedAt,
          });
        }
        if (base.mode === "live" && board) {
          if (liveKeptBoard) {
            // Keep the paper exactly as it is and speak the explanation.
            setLiveAutoPlay(false);
            setPlaybackPaused(false);
          } else {
            const startAt = liveResume ? previousStepCount + 1 : 1;
            setLiveStartRevealed(Math.min(nextStepCount, Math.max(1, startAt)));
            setLiveAutoPlay(true);
            setPlaybackPaused(false);
            setLivePlayKey((value) => value + 1);
          }
        }

        if (board) {
          setPhase("drawing");
          drawingTimer.current = window.setTimeout(() => {
            if (runSeq.current === runId) setPhase("ready");
          }, voiceCall ? 0 : reduceMotion ? 150 : 850);
        } else {
          setPhase("ready");
        }
      };

      for (let attempt = 0; attempt < MAX_WHITEBOARD_ATTEMPTS; attempt += 1) {
        if (runSeq.current !== runId) return;
        retryRequested = false;
        if (attempt > 0) {
          if (voiceCall) stopCallSpeech();
          // Reset any partial draft from the cut-off first attempt so a retry
          // never stacks two half-boards or duplicate assistant text.
          rawRef.current = "";
          draftSignatureRef.current = "";
          planSignatureRef.current = "";
          lastLessonTextRef.current = "";
          firstDeltaAt = 0;
          firstBoardAt = 0;
          setStreamError(null);
          setPhase("thinking");
          setPlan(base.plan ?? null);
          setPlanBoardReady(false);
          if (!base.board) {
            setPlan(null);
            setPlanPreview({ sessionId: base.id, prompt, subject: base.subject });
          }
          setActive(seed);
          if (!sharedView) {
            setSessions((previous) =>
              trimSessions([seed, ...previous.filter((session) => session.id !== seed.id)]),
            );
          }
        }
        let extractCallSpeech: ((flush: boolean) => void) | null = null;
        if (voiceCall) {
          const speechController = new AbortController();
          callSpeechAbortRef.current = speechController;
          let cursor = 0;
          let sentenceCount = 0;
          let sentenceIndex = 0;
          let draining = false;
          let playing = false;
          const queue: Array<{ text: string; key: string }> = [];

          const prefetchCallSentence = (item: { text: string; key: string }) => {
            const spoken = narrationTextFromLesson(item.text);
            const chunks = splitNarrationSpeechChunks(spoken);
            if (!chunks.length) return;
            const chunkKey = chunks.length > 1 ? `${item.key}~0` : item.key;
            if (
              narrationFailedRef.current.has(chunkKey) ||
              prefetchInFlightRef.current.has(chunkKey)
            ) {
              return;
            }
            startNarrationFetch(chunkKey, chunks[0], "low");
          };

          async function drainCallSpeech(): Promise<void> {
            if (draining) return;
            draining = true;
            try {
              while (queue.length && !speechController.signal.aborted) {
                if (narrationMuted) {
                  queue.length = 0;
                  break;
                }
                const item = queue.shift()!;
                const next = queue[0];
                if (next) prefetchCallSentence(next);
                playing = true;
                await playNarration(item.text, item.key, null, speechController.signal, {
                  latency: "low",
                });
                playing = false;
              }
            } catch {
              // Narration is best effort: the call text and board still land.
            } finally {
              playing = false;
              draining = false;
              if (queue.length && !speechController.signal.aborted) {
                void drainCallSpeech();
              }
            }
          }

          const enqueueCallSentence = (rawSentence: string) => {
            const clean = rawSentence.replace(/\s+/g, " ").trim();
            if (!clean || speechController.signal.aborted || narrationMuted) return;
            const timing = callTimingRef.current;
            if (timing && !timing.firstSentenceQueuedAt) {
              timing.firstSentenceQueuedAt = Date.now();
            }
            const key = `${assistantMessage.id}:call:${attempt}:${sentenceIndex}`;
            sentenceIndex += 1;
            queue.push({ text: clean, key });
            if (playing && queue.length <= 2) {
              prefetchCallSentence({ text: clean, key });
            }
            void drainCallSpeech();
          };

          extractCallSpeech = (flush: boolean) => {
            const raw = rawRef.current;
            // Envelope replies must not leak <plan> or partial tags into TTS:
            // wait for the <lesson> block before speaking anything. Plain-text
            // fallbacks (no leading tag) still stream normally.
            if (raw.trimStart().startsWith("<") && !raw.includes("<lesson>")) return;
            const batch = extractCallSpeechSentences(
              extractLessonText(raw),
              cursor,
              {
                first: sentenceCount === 0,
                // As soon as </lesson> arrives the final sentence can start
                // synthesizing while the board JSON is still streaming.
                flush: flush || raw.includes("</lesson>"),
              },
            );
            cursor = batch.cursor;
            for (const sentence of batch.sentences) {
              sentenceCount += 1;
              enqueueCallSentence(sentence);
            }
          };
        }
        const controller = new AbortController();
        abortRef.current = controller;
        try {
          await streamChat(
            attempt === 0 ? systemPrompt : `${systemPrompt}${WHITEBOARD_RETRY_ADDENDUM}`,
            aiMessages,
          {
              onDelta: (delta) => {
                if (runSeq.current !== runId) return;
                rawRef.current += delta;
                if (!firstDeltaAt) firstDeltaAt = Date.now();
                setPhase("streaming");
                if (voiceCall) extractCallSpeech?.(false);

                if (base.mode !== "live") {
                  const lessonText = extractLessonText(rawRef.current);
                  if (lessonText !== lastLessonTextRef.current) {
                    lastLessonTextRef.current = lessonText;
                    patchAssistant(seed.id, assistantMessage.id, lessonText);
                  }
                }

                const nextPlan = parseLessonPlan(rawRef.current);
                if (nextPlan) {
                  const planSignature = JSON.stringify(nextPlan);
                  if (planSignature !== planSignatureRef.current) {
                    planSignatureRef.current = planSignature;
                    setPlan(nextPlan);
                  }
                }
                // Steps only complete at a closing brace/bracket, so skip the
                // draft scan on ordinary text deltas.
                if (delta.includes("}") || delta.includes("]")) {
                  const draft = extractBoardDraft(rawRef.current, base.board);
                  if (draft?.steps.length) {
                    setPlanBoardReady(true);
                    const signature = JSON.stringify(draft);
                    if (signature !== draftSignatureRef.current) {
                      draftSignatureRef.current = signature;
                      if (!firstBoardAt) {
                        firstBoardAt = Date.now();
                        if (callTimingRef.current) {
                          callTimingRef.current.firstBoardAt = firstBoardAt;
                        }
                      }
                      applyBoardDraft(seed.id, draft);
                      if (base.mode === "live") {
                        const draftPreserved = Boolean(
                          base.board && isBoardPrefix(base.board, draft),
                        );
                        const draftStart = draftPreserved ? previousStepCount : 0;
                        const draftTranscript = buildBoardTranscript(
                          draft.steps,
                          draftStart,
                          draft.steps.length,
                        );
                        if (draftTranscript) {
                          patchAssistant(seed.id, assistantMessage.id, draftTranscript);
                        }
                      }
                      // Hand the screen to the paper the moment the first steps
                      // exist; the lesson text keeps streaming beside it.
                      setPlanPreview(null);
                    }
                  }
                }
              },
              onDone: () => {
                if (runSeq.current !== runId) return;
                if (abortRef.current === controller) abortRef.current = null;
                if (voiceCall && !controller.signal.aborted) {
                  const raw = rawRef.current;
                  if (isWhiteboardReplyComplete(repairWhiteboardReply(raw))) {
                    extractCallSpeech?.(true);
                  }
                }
                finish(rawRef.current, attempt, controller.signal.aborted);
              },
              onError: (message) => {
                if (runSeq.current !== runId) return;
                if (abortRef.current === controller) abortRef.current = null;
                failTurn(
                  message || "The tutor could not finish that reply. Tap Retry and I'll try again.",
                );
              },
              onGrounding: (references) => {
                if (runSeq.current !== runId) return;
                setActive((previous) => {
                  if (!previous || previous.id !== seed.id) return previous;
                  return {
                    ...previous,
                    updatedAt: Date.now(),
                    messages: previous.messages.map((message) =>
                      message.id === assistantMessage.id
                        ? {
                            ...message,
                            grounding: {
                              references: mergeGroundingReferences(
                                message.grounding?.references,
                                references,
                              ),
                            },
                          }
                        : message,
                    ),
                  };
                });
              },
            },
            undefined,
            subjectKeyFor(base.subject),
            controller.signal,
            retrievalQuery || undefined,
            programId,
            undefined,
            voiceCall ? "whiteboard_call" : "whiteboard",
            {
              sessionId: seed.id,
              turnId: `turn-${userMessage.id}`,
              userMessageId: userMessage.id,
              assistantMessageId: assistantMessage.id,
              sessionTitle: seed.title,
              ...(seed.subject ? { sessionSubject: seed.subject } : {}),
              sessionMode: seed.mode,
            },
          );
          } finally {
          if (abortRef.current === controller) abortRef.current = null;
        }
        if (!retryRequested) break;
      }
    },
    [
      applyBoardDraft,
      clearPrefetch,
      narrationMuted,
      patchAssistant,
      playNarration,
      programId,
      reduceMotion,
      setActive,
      setSessions,
      sharedView,
      startNarrationFetch,
      stopCallSpeech,
      stopDrawingTimer,
      studentName,
      user?.id,
    ],
  );

  const startLesson = useCallback(
    async (
      subjectLabel: string | null,
      prompt: string,
      payload: AttachmentPayload | null,
      focus: WhiteboardSubjectFocus | null = null,
      chosenMode: TutorMode = mode,
      preloadedQueue: WhiteboardPastQuestion[] | null = null,
    ) => {
      // Clicking Start twice while verified questions are loading must not
      // launch two lessons and skip/lose the first queued question.
      if (startLessonLoadingRef.current) return;
      const startToken = startLessonSeq.current + 1;
      startLessonSeq.current = startToken;
      const prior = setupPriorKnowledge.replace(/\s+/g, " ").trim().slice(0, 160);
      const cleanFocus = normalizeSubjectFocus(
        focus?.syllabusTopics,
        focus?.pastQuestionYears,
      );
      const hasFocus =
        cleanFocus.syllabusTopics.length > 0 || cleanFocus.pastQuestionYears.length > 0;
      let pastQuestionQueue = preloadedQueue ?? [];
      let loadController: AbortController | null = null;
      if (
        cleanFocus.pastQuestionYears.length > 0 &&
        pastQuestionQueue.length === 0
      ) {
        startLessonLoadingRef.current = true;
        const controller = new AbortController();
        loadController = controller;
        startLessonAbortRef.current?.abort();
        startLessonAbortRef.current = controller;
        try {
          pastQuestionQueue = await loadVerifiedWhiteboardQuestions({
            program: programId,
            subject: subjectLabel,
            years: cleanFocus.pastQuestionYears,
            signal: controller.signal,
          });
        } catch (error) {
          // A bank/schema failure must not block Start; the normalised empty
          // queue keeps the clearly framed exam-style fallback.
          pastQuestionQueue = [];
          if (!controller.signal.aborted) {
            console.warn("[whiteboard] verified questions unavailable", error);
          }
        } finally {
          if (startLessonAbortRef.current === controller) {
            startLessonAbortRef.current = null;
          }
          if (startLessonSeq.current === startToken) {
            startLessonLoadingRef.current = false;
          }
        }
      }
      if (
        startLessonSeq.current !== startToken ||
        loadController?.signal.aborted
      ) {
        return;
      }
      const lessonPrompt = adaptStartPromptForVerifiedQuestions(prompt, pastQuestionQueue);
      const base = createSession({
        title: sessionTitleFromPrompt(prompt, subjectLabel),
        subject: subjectLabel,
        examProgram: programId,
        mode: chosenMode,
      });
      const withSetup: WhiteboardSession = {
        ...base,
        settings: {
          ...base.settings,
          confidence: setupConfidence,
          priorKnowledge: prior || undefined,
          diagnostic: setupDiagnostic,
          ...(cleanFocus.syllabusTopics.length
            ? { syllabusTopics: cleanFocus.syllabusTopics }
            : {}),
          ...(cleanFocus.pastQuestionYears.length
            ? { pastQuestionYears: cleanFocus.pastQuestionYears }
            : {}),
          ...(pastQuestionQueue.length
            ? { pastQuestionQueue }
            : {}),
          ...(hasFocus ? { focusCompleted: 0 } : {}),
        },
      };
      const session: WhiteboardSession = pendingSources.length
        ? { ...withSetup, sources: pendingSources }
        : withSetup;
      track("whiteboard_lesson_start", {
        mode: chosenMode,
        program: programId,
        sources: session.sources.length,
        hasAttachment: Boolean(payload),
      });
      setPendingSources([]);
      setMode(chosenMode);
      setSharedView(false);
      void runTurn(session, lessonPrompt, payload);
    },
    [mode, pendingSources, programId, runTurn, setupConfidence, setupDiagnostic, setupPriorKnowledge],
  );

  const newLesson = useCallback(() => {
    runSeq.current += 1;
    startLessonSeq.current += 1;
    startLessonLoadingRef.current = false;
    startLessonAbortRef.current?.abort();
    startLessonAbortRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    stopDrawingTimer();
    stopCallSpeech();
    clearPrefetch();
    setActive(null);
    setPhase("idle");
    setStreamError(null);
    setPageIndex(0);
    setInput("");
    setCollapsed(false);
    setHistoryOpen(false);
    // Confidence, prior knowledge and the diagnostic choice are the student's
    // preparation for the next fresh lesson; keep them until changed.
    setPlanPreview(null);
    setPlan(null);
    setPlanBoardReady(false);
    setMaterialsOpen(false);
    setMaterialError(null);
    setMaterialProgress(null);
    materialJobRef.current += 1;
    pdfExtractionRef.current.clear();
    setMaterialBusy(false);
    setPendingSources([]);
    setShareOpen(false);
    setCompleteOpen(false);
    setSharedView(false);
    setLiveAutoPlay(false);
    setPlaybackPaused(false);
    setLiveStartRevealed(1);
    setRevealedTopic(0);
    setFocusStep(null);
    revealedCountRef.current = 0;
    setRevealedCount(0);
    setCheckpointActive(false);
    pageIndexRef.current = 0;
    answerNarrationIdsRef.current.clear();
    clearAttachment();
  }, [clearAttachment, clearPrefetch, setActive, stopCallSpeech, stopDrawingTimer]);

  const openSession = useCallback(
    (session: WhiteboardSession) => {
      runSeq.current += 1;
      startLessonSeq.current += 1;
      startLessonLoadingRef.current = false;
      startLessonAbortRef.current?.abort();
      startLessonAbortRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
      stopDrawingTimer();
      stopCallSpeech();
      clearPrefetch();
      const normalized = normalizeSession(session);
      const opened: WhiteboardSession = {
        ...normalized,
        messages: [...normalized.messages],
        ink: { ...normalized.ink },
        sources: [...normalized.sources],
        answers: { ...normalized.answers },
      };
      // Set the ref now so even an immediately-resolving recovery cannot race
      // the first render of the opened lesson.
      activeRef.current = opened;
      setActive(opened);
      setMode(normalized.mode);
      setSharedView(false);
      setPhase("ready");
      setStreamError(null);
      setPageIndex(0);
      setHistoryOpen(false);
      setCollapsed(false);
      setPlanPreview(null);
      setLiveAutoPlay(false);
      setPlaybackPaused(false);
      setLivePlayKey((value) => value + 1);
      setLiveStartRevealed(1);
      setRevealedTopic(0);
      setFocusStep(null);
      revealedCountRef.current = 0;
      setRevealedCount(0);
      setCheckpointActive(false);
      pageIndexRef.current = 0;
      answerNarrationIdsRef.current.clear();
      const openedRun = runSeq.current;
      void recoverCloudSession(normalized).then((recovery) => {
        if (runSeq.current !== openedRun) return;
        const current = activeRef.current;
        if (!current || current !== opened) return;
        if (recovery.changed) {
          const recovered: WhiteboardSession = {
            ...recovery.session,
            messages: [...recovery.session.messages],
            ink: { ...recovery.session.ink },
            sources: [...recovery.session.sources],
            answers: { ...recovery.session.answers },
          };
          setActive((previous) => (previous === opened ? recovered : previous));
          if (!sharedView) {
            setSessions((previous) =>
              trimSessions([
                recovered,
                ...previous.filter((entry) => entry.id !== recovered.id),
              ]),
            );
          }
          if (recovery.recoveredTurnIds.length > 0) {
            setPhase("ready");
            setStreamError(null);
            toast("Lesson reply recovered", {
              description: "A saved reply finished on the server, so I restored it.",
            });
          }
        }
        if (recovery.needsRetry.length > 0) {
          setCollapsed(false);
          setStreamError(
            "The previous reply was interrupted before it finished. Tap Retry and I'll try that turn again.",
          );
          setPhase("error");
        }
      });
    },
    [
      clearPrefetch,
      recoverCloudSession,
      setActive,
      setSessions,
      sharedView,
      stopCallSpeech,
      stopDrawingTimer,
    ],
  );

  const deleteSession = useCallback(
    (id: string) => {
      const target = sessions.find((session) => session.id === id);
      if (!target) return;
      markCloudSessionDeleted(target);
      if (activeRef.current?.id === id) newLesson();
      toast("Lesson deleted", {
        action: {
          label: "Undo",
          onClick: () => restoreCloudSession(target),
        },
      });
    },
    [markCloudSessionDeleted, newLesson, restoreCloudSession, sessions],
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
    void runTurn(
      base,
      lastUser.content,
      cached?.attachment ?? null,
      cached?.materials,
      cached?.options,
    );
  }, [busy, runTurn]);

  const pendingPayload = useCallback((): AttachmentPayload | null => (attachment
    ? { base64: attachment.base64, mimeType: attachment.mimeType, name: attachment.name }
    : null), [attachment]);

  const submitPrompt = useCallback(
    (
      rawText: string,
      options: {
        clearDraft?: boolean;
        subjectOverride?: string | null;
        focusOverride?: WhiteboardSubjectFocus | null;
        voiceCall?: boolean;
      } = {},
    ) => {
      if (busy || isProcessing || sharedView) return;
      const text = rawText.trim();
      const payload = pendingPayload();
      const current = activeRef.current;
      const sources = current?.sources ?? pendingSources;
      const hasDirectFile = sources.some((source) => materialAttachmentsRef.current.has(source.id));
      if (!text && !payload && !hasDirectFile) return;
      const directPdf = payload?.mimeType === "application/pdf" || (!payload && hasDirectFile);
      const prompt = text || (directPdf ? MATERIAL_LESSON_PROMPT : PHOTO_LESSON_PROMPT);
      if (options.clearDraft !== false) setInput("");
      clearAttachment();
      if (current) {
        void runTurn(
          current,
          prompt,
          payload,
          undefined,
          options.voiceCall ? { voiceCall: true } : undefined,
        );
        return;
      }
      const nextFocus = options.focusOverride
        ? normalizeSubjectFocus(
            options.focusOverride.syllabusTopics,
            options.focusOverride.pastQuestionYears,
          )
        : null;
      const hasFocus = Boolean(
        nextFocus &&
          (nextFocus.syllabusTopics.length > 0 || nextFocus.pastQuestionYears.length > 0),
      );
      const subjectLabel = options.subjectOverride ?? null;
      const startPrompt =
        hasFocus && nextFocus
          ? buildSubjectFocusPrompt({
              program: programId,
              subject: subjectLabel,
              topics: nextFocus.syllabusTopics,
              years: nextFocus.pastQuestionYears,
              request: text || prompt,
            })
          : prompt;
      startLesson(subjectLabel, startPrompt, payload, nextFocus);
    },
    [
      busy,
      clearAttachment,
      isProcessing,
      pendingPayload,
      pendingSources,
      programId,
      runTurn,
      sharedView,
      startLesson,
    ],
  );

  const send = useCallback(
    (subjectOverride: string | null = null, focusOverride: WhiteboardSubjectFocus | null = null) => {
      submitPrompt(input, { clearDraft: true, subjectOverride, focusOverride });
    },
    [input, submitPrompt],
  );

  const sendVoice = useCallback(
    (utterance: string) => {
      // Voice starts a turn directly like a phone call, but any typed draft is
      // left alone because the student did not send it.
      submitPrompt(utterance, {
        clearDraft: false,
        subjectOverride: null,
        voiceCall: true,
      });
    },
    [submitPrompt],
  );

  const sendModePrompt = useCallback(
    (prompt: string) => {
      // Mode controls stay available during an ongoing lesson; any typed
      // draft is left untouched.
      submitPrompt(prompt, { clearDraft: false, subjectOverride: null });
    },
    [submitPrompt],
  );

  const patchSource = useCallback(
    (id: string, patch: Partial<SourceMaterial>) => {
      setActive((previous) =>
        previous
          ? {
              ...previous,
              updatedAt: Date.now(),
              sources: previous.sources.map((source) =>
                source.id === id ? { ...source, ...patch } : source,
              ),
            }
          : previous,
      );
      setPendingSources((previous) =>
        previous.map((source) => (source.id === id ? { ...source, ...patch } : source)),
      );
    },
    [setActive],
  );

  /**
   * PDFs are more than a text extract. The trimmed original goes to the tutor
   * as an inline PDF, so scanned pages, diagrams and layout survive. Text is
   * still read in the background for the materials drawer and saved lessons.
   */
  const addPdfMaterial = useCallback(
    async (file: File, { attachToPrompt = false }: { attachToPrompt?: boolean } = {}) => {
      if (file.size > MAX_TUTOR_PDF_SOURCE_BYTES) {
        toast.error("That PDF is larger than 20 MB. Choose a smaller file or split it.");
        return;
      }

      const job = materialJobRef.current + 1;
      materialJobRef.current = job;
      setMaterialBusy(true);
      setMaterialError(null);
      setMaterialProgress({ stage: "Preparing the PDF", pct: 2 });
      if (activeRef.current && !attachToPrompt) setMaterialsOpen(true);

      try {
        const prepared = await preparePdfForTutor(file, (progress) => {
          if (materialJobRef.current === job) setMaterialProgress(progress);
        });
        const source = createPdfSourceMaterial(prepared);
        const payload: AttachmentPayload = {
          base64: prepared.base64,
          mimeType: "application/pdf",
          name: prepared.file.name,
        };
        materialAttachmentsRef.current.set(source.id, payload);

        const current = activeRef.current;
        const detail = prepared.trimmed
          ? `Using the first ${prepared.pageCount} page${prepared.pageCount === 1 ? "" : "s"} within the tutor's upload limit.`
          : "The tutor reads the original PDF pages directly.";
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
          toast.success(`${source.name} added to this lesson`, { description: detail });
        } else {
          setPendingSources((previous) =>
            [
              ...previous.filter((entry) => entry.name !== source.name),
              source,
            ].slice(-MAX_SOURCES),
          );
          toast.success(`${source.name} ready`, { description: detail });
        }

        if (attachToPrompt) {
          adoptAttachment({
            file: prepared.file,
            base64: prepared.base64,
            mimeType: "application/pdf",
            name: prepared.file.name,
          });
        }

        // Read the text for the materials drawer and saved lessons. Keeping the
        // promise also lets a turn that starts immediately reuse this text for
        // text-only provider fallbacks, without sending the PDF twice.
        const extractionPromise = extractMaterial(
          prepared.file,
          (progress) => {
            if (materialJobRef.current === job) setMaterialProgress(progress);
          },
          { pdfBytes: prepared.bytes },
        );
        pdfExtractionRef.current.set(source.id, extractionPromise);
        void extractionPromise
          .then((extraction) => {
            patchSource(source.id, {
              text: extraction.text.slice(0, 500_000),
              pages: extraction.pages ?? prepared.pageCount,
              charCount: extraction.charCount,
              excerpt: buildSourceExcerpt(extraction.text),
              truncated: prepared.trimmed || extraction.truncated,
            });
          })
          .catch((error) => {
            // Some PDFs cannot be text-extracted (for example a pure scan in an
            // offline WebView). The original PDF was still attached above.
            console.warn("[whiteboard] PDF preview extraction skipped:", errorMessage(error));
          })
          .finally(() => {
            if (materialJobRef.current === job) setMaterialProgress(null);
          });
      } catch (error) {
        const message = errorMessage(error);
        setMaterialError(message);
        toast.error(message);
      } finally {
        if (materialJobRef.current === job) setMaterialBusy(false);
      }
    },
    [adoptAttachment, patchSource, setActive],
  );

  const addMaterial = useCallback(
    async (file: File) => {
      const kind = materialKindFor(file);
      if (!kind) {
        toast.error("Use a PDF, DOCX, text file or a clear photo of a page.");
        return;
      }
      if (kind === "pdf") {
        await addPdfMaterial(file);
        return;
      }
      if (file.size > MAX_MATERIAL_BYTES) {
        toast.error("That file is larger than 50MB.");
        return;
      }
      const job = materialJobRef.current + 1;
      materialJobRef.current = job;
      setMaterialBusy(true);
      setMaterialError(null);
      setMaterialProgress({ stage: "Preparing your file", pct: 2 });
      if (activeRef.current) setMaterialsOpen(true);
      try {
        const extraction = await extractMaterial(file, (progress) => {
          if (materialJobRef.current === job) setMaterialProgress(progress);
        });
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
        if (materialJobRef.current === job) {
          setMaterialBusy(false);
          setMaterialProgress(null);
        }
      }
    },
    [addPdfMaterial, setActive],
  );

  // PDFs are sent whole; other documents become parsed lesson sources and
  // images stay vision attachments. This matches the Solvely tutor split.
  const handlePickFile = useCallback(
    (file: File) => {
      const kind = materialKindFor(file);
      if (kind === "pdf") {
        void addPdfMaterial(file, { attachToPrompt: true });
        return;
      }
      if (kind && kind !== "image") {
        void addMaterial(file);
        return;
      }
      void addAttachment(file);
    },
    [addAttachment, addMaterial, addPdfMaterial],
  );

  const removeSource = useCallback(
    (id: string) => {
      setMaterialError(null);
      materialAttachmentsRef.current.delete(id);
      pdfExtractionRef.current.delete(id);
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

  const askAboutSource = useCallback(
    (source: SourceMaterial) => {
      const current = activeRef.current;
      if (!current || busy) return;
      if (
        source.kind === "pdf" &&
        !materialAttachmentsRef.current.has(source.id) &&
        !source.text?.trim()
      ) {
        toast.error("This PDF needs to be attached again before the tutor can read its pages.");
        return;
      }
      setMaterialsOpen(false);
      void runTurn(
        current,
        `${MATERIAL_LESSON_PROMPT} The file is "${source.name}".`,
        null,
        undefined,
        { intent: "lesson" },
      );
    },
    [busy, runTurn],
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
      const current = activeRef.current;
      const previousState = current?.checkpointState?.[questionId];
      const question = current?.board?.questions?.find((entry) => entry.id === questionId);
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
      if (
        !sharedView &&
        current &&
        question &&
        (status === "correct" || status === "incorrect") &&
        previousState !== status
      ) {
        setLearnerMemory((previous) =>
          recordWhiteboardCheckpoint(normalizeWhiteboardLearnerMemory(previous), {
            skill: question.skill,
            lessonTitle: current.board?.title || current.title,
            subject: current.subject,
            mode: current.mode,
            correct: status === "correct",
            at: Date.now(),
          }),
        );
      }
      track("whiteboard_checkpoint_result", { status });
    },
    [setActive, setLearnerMemory, sharedView],
  );

  const updateLessonSettings = useCallback(
    (patch: Partial<NonNullable<WhiteboardSession["settings"]>>) => {
      // Preparation fields live in the launcher too, so a change saved from an
      // active lesson is honoured by the next fresh lesson, not only on the
      // current session snapshot.
      if (patch.confidence !== undefined) setSetupConfidence(patch.confidence);
      if (typeof patch.priorKnowledge === "string") {
        setSetupPriorKnowledge(patch.priorKnowledge.slice(0, 160));
      }
      if (typeof patch.diagnostic === "boolean") setSetupDiagnostic(patch.diagnostic);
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
      void runTurn(
        current,
        `Explain this part of the board in more detail, as if I circled it: "${clean}"`,
        null,
        undefined,
        { intent: "follow_up", selectionText: clean },
      );
    },
    [busy, runTurn, setActive, sharedView],
  );

  /**
   * Student-paced continuation: instead of an arbitrary 10/20/30-minute timer
   * the student asks for the next idea when they are ready. Each part gets its
   * own board and checkpoints, so the lesson can chain without a fixed promise.
   */
  const continueLesson = useCallback(() => {
    const current = activeRef.current;
    if (!current || busy || sharedView) return;
    if (!current.board?.steps.length) return;
    setCompleteOpen(false);
    setCollapsed(false);
    setTool("hand");
    track("whiteboard_continue_lesson", {
      steps: current.board.steps.length,
      mode: current.mode,
    });
    void runTurn(
      current,
      buildContinueLessonPrompt(current),
      null,
      undefined,
      { intent: "continue" },
    );
  }, [busy, runTurn, sharedView]);

  const askAboutCheckpoint = useCallback(
    (question: BoardQuestion, correct: boolean) => {
      const current = activeRef.current;
      if (!current || busy) return;
      if (sharedView) {
        toast("This shared lesson is read-only. Start your own lesson to ask about it.");
        return;
      }
      if (!current.board?.questions?.some((entry) => entry.id === question.id)) return;
      const selected = current.answers?.[question.id];
      const typed = current.answerText?.[question.id]?.trim() ?? "";
      const chosen =
        question.kind === "short_answer"
          ? typed || "(no answer)"
          : typeof selected === "number"
            ? question.options[selected] ?? "(no answer)"
            : "(no answer)";
      const correctAnswer =
        question.kind === "short_answer"
          ? (question.acceptedAnswers ?? []).join(" or ")
          : question.options[question.correctIndex] ?? "";
      const explanation = question.explanation?.trim();
      const prompt = correct
        ? `I got this checkpoint right: "${question.prompt}". Give me one harder exam-style question on the same idea and add a short step showing how to crack it.`
        : `I got this checkpoint wrong: "${question.prompt}". I answered "${chosen}". The correct answer is "${correctAnswer}".${explanation ? ` The board's explanation was: "${explanation}".` : ""} Explain what I got wrong and add one short correction step to the board.`;
      setCollapsed(false);
      track("whiteboard_checkpoint_followup", {
        correct,
        kind: question.kind ?? "multiple_choice",
      });
      void runTurn(current, prompt, null, undefined, {
        intent: "checkpoint_help",
        checkpointFocus: { questionId: question.id, correct },
        focusStepIndex: Math.max(0, question.afterStep - 1),
      });
    },
    [busy, runTurn, sharedView],
  );

  const handleStepRevealed = useCallback((count: number) => {
    const nextCount = Math.max(0, count);
    revealedCountRef.current = nextCount;
    setRevealedCount(nextCount);
    setRevealedTopic(Math.max(0, nextCount - 1));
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
    setCheckpointActive(active);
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
    setLearnerMemory((previous) =>
      rememberWhiteboardLesson(normalizeWhiteboardLearnerMemory(previous), {
        title: current.board?.title || current.title,
        subject: current.subject,
        mode: current.mode,
        at: Date.now(),
      }),
    );
    setCompleteOpen(true);
    setCollapsed(true);
    setTool("hand");
    track("whiteboard_lesson_completed", {
      steps: current.board?.steps.length ?? 0,
      mode: current.mode,
    });
  }, [busy, setActive, setLearnerMemory, sharedView]);

  const openShare = useCallback(() => {
    if (!activeRef.current) return;
    setCompleteOpen(false);
    setShareOpen(true);
  }, []);

  const addStroke = useCallback(
    (stroke: InkStroke) => {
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
    [pageKey, setActive],
  );

  const eraseStrokes = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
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
    [pageKey, setActive],
  );

  const handleToolChange = useCallback(
    (next: InkTool) => {
      setTool(next);
    },
    [],
  );

  // Dock Follow-tutor: snap the camera back to the newest writing.
  const handleFollowTutor = useCallback(() => {
    setFollowNonce((value) => value + 1);
    track("whiteboard_follow_tutor", {});
  }, []);

  const handlePageChange = (page: number) => {
    if (!active?.board) return;
    setPageIndex(Math.max(0, page));
    setCollapsed(false);
  };

  // Split-screen drag: the board and the transcript share the page vertically
  // and the divider can be dragged to any division the student likes.
  const SPLIT_MIN = 0.3;
  const SPLIT_MAX = 0.78;
  const SPLIT_DEFAULT = 0.62;
  const clampSplit = (value: number) =>
    Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(value * 1000) / 1000));
  const [splitFraction, setSplitFraction] = useState(() => {
    if (typeof window === "undefined") return SPLIT_DEFAULT;
    const stored = Number(window.localStorage.getItem("whiteboard:split"));
    return Number.isFinite(stored) && stored >= SPLIT_MIN && stored <= SPLIT_MAX
      ? stored
      : SPLIT_DEFAULT;
  });
  const [splitDragging, setSplitDragging] = useState(false);
  const splitDragRef = useRef<{ pointerId: number; startY: number; startFraction: number } | null>(
    null,
  );
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem("whiteboard:split", String(splitFraction));
    } catch {
      // Storage may be unavailable; the split still works for this session.
    }
  }, [splitFraction]);

  useEffect(() => {
    try {
      window.localStorage.setItem("whiteboard:avatar", avatarVisible ? "1" : "0");
    } catch {
      // The avatar preference is best-effort; it still works for this session.
    }
  }, [avatarVisible]);

  const handleAvatarSplitChange = useCallback((value: number) => {
    setSplitFraction((previous) => {
      const next = Math.min(0.78, Math.max(0.3, Math.round(value * 1000) / 1000));
      return Math.abs(next - previous) < 0.0005 ? previous : next;
    });
  }, []);

  const handleAvatarCollapsedChange = useCallback((value: boolean) => {
    setCollapsed(value);
  }, []);

  const hideAvatar = useCallback(() => setAvatarVisible(false), []);
  const showAvatar = useCallback(() => setAvatarVisible(true), []);

  const handleSplitPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    splitDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startFraction: splitFraction,
    };
    setSplitDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handleSplitPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = splitDragRef.current;
    const container = mainRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !container) return;
    const rect = container.getBoundingClientRect();
    if (!rect.height) return;
    const delta = (event.clientY - drag.startY) / rect.height;
    setSplitFraction(clampSplit(drag.startFraction + delta));
  };

  const handleSplitPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (splitDragRef.current?.pointerId !== event.pointerId) return;
    splitDragRef.current = null;
    setSplitDragging(false);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    track("whiteboard_split_resized", { fraction: splitFraction });
  };

  const adjustSplit = (delta: number) => {
    setSplitFraction((value) => clampSplit(value + delta));
  };

  const currentBoard = active?.board ?? null;
  const currentNarrationPlan = useMemo(() => {
    if (!currentBoard || narrationStepIndex == null) return null;
    const step = currentBoard.steps[narrationStepIndex];
    if (!step) return null;
    return buildStepNarrationPlan(step, narrationStepIndex, currentBoard.steps.length);
  }, [currentBoard, narrationStepIndex]);
  const narrationSource =
    narrationActive && narrationProgress != null && currentNarrationPlan
      ? highlightStepNarration(currentNarrationPlan, narrationProgress)?.source ?? null
      : null;
  const liveRevealPending =
    active?.mode === "live" &&
    liveAutoPlay &&
    Boolean(currentBoard?.steps.length) &&
    revealedCount < (currentBoard?.steps.length ?? 0);
  const tutorVoiceBusy = Boolean(
    active &&
      (busy ||
        isProcessing ||
        phase === "drawing" ||
        narrationActive ||
        liveRevealPending),
  );
  const tutorVoiceSpeaking = Boolean(
    active &&
      narrationActive &&
      !playbackPaused &&
      !narrationMuted &&
      narrationStatus !== "paused" &&
      narrationStatus !== "blocked" &&
      narrationStatus !== "error" &&
      narrationStatus !== "idle",
  );
  const tutorVoiceError = Boolean(streamError) || phase === "error";
  const focusDisplay = useMemo(() => {
    if (!active) return null;
    const progress = resolveWhiteboardFocusProgress(
      {
        syllabusTopics: active.settings?.syllabusTopics,
        pastQuestionYears: active.settings?.pastQuestionYears,
        verifiedQuestions: active.settings?.pastQuestionQueue,
      },
      active.settings?.focusCompleted,
      { advancing: false, hasBoard: Boolean(active.board?.steps.length) },
    );
    if (progress.total === 0) return null;
    const currentLabel = progress.active
      ? `Focus ${progress.active.position} of ${progress.total}: ${focusItemShortLabel(progress.active)}`
      : `Selected focus complete (${progress.total} of ${progress.total})`;
    const badge = progress.active
      ? progress.active.kind === "topic"
        ? "Syllabus"
        : progress.active.kind === "question"
          ? "Verified PQ"
          : "Exam style"
      : "Complete";
    const nextLabel =
      progress.next && progress.next.position !== progress.active?.position
        ? focusItemShortLabel(progress.next)
        : null;
    return {
      completed: progress.completed,
      total: progress.total,
      currentLabel,
      badge,
      nextLabel,
    };
  }, [active]);
  const canContinueLesson = Boolean(
    active &&
      currentBoard?.steps.length &&
      !busy &&
      !checkpointActive &&
      (active.mode !== "live" ||
        !liveAutoPlay ||
        (revealedCount >= currentBoard.steps.length && narrationStatus === "idle")),
  );
  const starters = useMemo(() => WHITEBOARD_STARTERS, []);
  const headerSubject = active?.subject ?? null;

  const topics = useMemo(() => {
    if (!active) return [];
    // The board is the source of truth for topics: a continued or appended
    // lesson grows past the original plan, and every step should be jumpable.
    const boardSteps = active.board?.steps ?? [];
    if (boardSteps.length) {
      return boardSteps.map((step, index) => ({
        index,
        label: step.label,
        body: step.body,
      }));
    }
    return (active.plan?.steps ?? []).map((label, index) => ({ index, label, body: "" }));
  }, [active]);

  const activeTopicIndex = active?.mode === "live" ? revealedTopic : pageIndex;

  // Notes lessons speak the finished explanation once the board lands. A live
  // follow-up that kept the board has no new step to write, so its <lesson>
  // reply is spoken as a single answer instead of leaving the tutor silent.
  useEffect(() => {
    if (!active || sharedView || !active.board) return;
    if (phase !== "drawing" && phase !== "ready") return;
    const assistant = [...active.messages]
      .reverse()
      .find((message) => message.role === "assistant" && message.content.trim());
    if (!assistant) return;
    const liveAnswer = active.mode === "live" && answerNarrationIdsRef.current.has(assistant.id);
    if (active.mode !== "notes" && !liveAnswer) return;
    const text = narrationTextFromLesson(extractLessonText(assistant.content));
    if (!text) return;
    const key = `${active.id}:${assistant.id}`;
    if (narratedLessonKeyRef.current === key) return;
    narratedLessonKeyRef.current = key;
    if (liveAnswer) answerNarrationIdsRef.current.delete(assistant.id);
    const cacheKey = narrationCacheKey([active.id, assistant.id]);
    void playNarration(text, cacheKey, null, new AbortController().signal);
  }, [active, phase, playNarration, sharedView]);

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

        {active && !sharedView && !avatarVisible && (
          <button
            type="button"
            onClick={showAvatar}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground/80 transition-colors hover:bg-secondary/70"
            aria-label="Show the 3D tutor"
            title="Show the 3D tutor"
          >
            <PersonStanding className="h-[18px] w-[18px]" />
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

      <main
        ref={mainRef}
        className={cn(
          "mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-2.5 px-3 pb-[max(0.65rem,env(safe-area-inset-bottom))]",
          splitDragging && "select-none",
        )}
      >
        {active && !sharedView && focusDisplay && (
          <div
            className="flex shrink-0 items-center gap-2 rounded-xl border border-border/60 bg-card/75 px-2.5 py-1.5 text-[10.5px] shadow-sm"
            role="status"
            aria-live="polite"
            aria-label={`Subject focus progress: ${focusDisplay.currentLabel}`}
            data-whiteboard-focus-progress=""
            data-focus-completed={focusDisplay.completed}
            data-focus-total={focusDisplay.total}
          >
            <span
              className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary/10 text-primary"
              aria-hidden="true"
            >
              <Target className="h-3 w-3" />
            </span>
            <span
              className="min-w-0 flex-1 truncate font-semibold text-foreground/90"
              title={
                focusDisplay.nextLabel
                  ? `${focusDisplay.currentLabel} · Next: ${focusDisplay.nextLabel}`
                  : focusDisplay.currentLabel
              }
            >
              {focusDisplay.currentLabel}
            </span>
            <span className="shrink-0 rounded-full bg-primary/[0.08] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-primary">
              {focusDisplay.badge}
            </span>
          </div>
        )}
        <div
          className={cn(
            "relative flex min-h-0 flex-col",
            active && !collapsed ? "shrink-0" : "flex-1",
          )}
          style={
            active && !collapsed
              ? { height: `${(splitFraction * 100).toFixed(2)}%`, minHeight: 220 }
              : undefined
          }
        >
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
                    playKey={`${active.id}:${livePlayKey}`}
                    startRevealed={liveStartRevealed}
                    focusStep={focusStep}
                    followNonce={followNonce}
                    onStepRevealed={handleStepRevealed}
                    onCheckpointActive={handleCheckpointActive}
                    onStepSpoken={handleStepSpoken}
                    voiceMuted={narrationMuted}
                    onToggleVoiceMuted={toggleVoiceMuted}
                    narrationProgress={narrationProgress}
                    narrationStepIndex={narrationStepIndex}
                    narrationStatus={narrationStatus}
                    onAskCheckpoint={sharedView ? undefined : askAboutCheckpoint}
                    onContinueLesson={sharedView ? undefined : continueLesson}
                    onExport={handleExport}
                    onOpenSettings={sharedView ? undefined : () => setSettingsOpen(true)}
                    speechLanguage={active.settings?.language ?? "en"}
                    examProgramId={programId}
                    compact={active.settings?.density === "compact"}
                    dock={
                      <TutorDock
                        tool={tool}
                        onToolChange={handleToolChange}
                        paused={playbackPaused}
                        pauseAvailable={
                          !sharedView &&
                          active.mode === "live" &&
                          liveAutoPlay &&
                          !active.endedAt
                        }
                        onTogglePause={togglePlaybackPause}
                        onFollowTutor={handleFollowTutor}
                      />
                    }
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
                  confidence={setupConfidence}
                  onConfidenceChange={setSetupConfidence}
                  priorKnowledge={setupPriorKnowledge}
                  onPriorKnowledgeChange={setSetupPriorKnowledge}
                  diagnostic={setupDiagnostic}
                  onDiagnosticChange={setSetupDiagnostic}
                  onAsk={(subject, focus) => send(subject, focus ?? null)}
                  onStart={(subject, prompt, focus) => {
                    const payload = pendingPayload();
                    if (payload) clearAttachment();
                    setInput("");
                    startLesson(subject, prompt, payload, focus ?? null);
                  }}
                  onOpenSession={openSession}
                  onOpenHistory={() => setHistoryOpen(true)}
                  mode={mode}
                  onModeChange={setMode}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {active && !collapsed && (
          <div
            role="separator"
            data-avatar-split-handle=""
            aria-orientation="horizontal"
            aria-label="Drag to resize the board and the transcript"
            aria-valuenow={Math.round(splitFraction * 100)}
            aria-valuemin={Math.round(SPLIT_MIN * 100)}
            aria-valuemax={Math.round(SPLIT_MAX * 100)}
            tabIndex={0}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              handleSplitPointerDown(event);
            }}
            onPointerMove={handleSplitPointerMove}
            onPointerUp={handleSplitPointerUp}
            onPointerCancel={handleSplitPointerUp}
            onLostPointerCapture={handleSplitPointerUp}
            onDoubleClick={() => adjustSplit(SPLIT_DEFAULT - splitFraction)}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp") {
                event.preventDefault();
                adjustSplit(0.05);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                adjustSplit(-0.05);
              }
            }}
            className="group relative z-30 flex h-6 w-full shrink-0 cursor-row-resize touch-none select-none items-center justify-center"
            title="Drag to resize"
          >
            <span
              className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border/70 transition-colors group-hover:bg-primary/30"
              aria-hidden="true"
            />
            <span
              data-avatar-split-knob=""
              className={cn(
                "relative h-1.5 w-16 rounded-full border border-border/70 bg-card shadow-sm transition-colors",
                splitDragging
                  ? "border-primary/40 bg-primary/60"
                  : "group-hover:border-primary/30 group-hover:bg-primary/40 group-active:bg-primary/60",
              )}
            />
          </div>
        )}

        {active && (
          <TranscriptPanel
            messages={active.messages}
            phase={phase}
            error={streamError}
            collapsed={collapsed}
            onToggle={() => setCollapsed((value) => !value)}
            onStop={() => {
              abortRef.current?.abort();
              stopNarrationFromUi();
            }}
            onRetry={retry}
            hasBoard={Boolean(currentBoard)}
            narrationActive={narrationActive}
            narrationStatus={narrationStatus}
            narrationProgress={narrationProgress}
            narrationStepIndex={narrationStepIndex}
            narrationSource={narrationSource}
            narrationSpeed={narrationSpeed}
            onNarrationSpeed={sharedView ? undefined : cycleNarrationSpeed}
            onResumeNarration={sharedView ? undefined : resumeBlockedNarration}
            revealedStepCount={active.mode === "live" && liveAutoPlay ? revealedCount : null}
            onStopNarration={stopNarrationFromUi}
            onContinueLesson={sharedView || !canContinueLesson ? undefined : continueLesson}
            fillHeight={Boolean(active && !collapsed)}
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
            onVoiceSend={sendVoice}
            onVoiceStart={holdLessonForVoice}
            onVoiceEnd={releaseLessonVoiceHold}
            tutorBusy={tutorVoiceBusy}
            tutorSpeaking={tutorVoiceSpeaking}
            tutorCheckpoint={checkpointActive}
            tutorError={tutorVoiceError}
            onVoiceCallStateChange={setVoiceCallState}
            onModePrompt={sendModePrompt}
            modeTopicContext={active?.title ?? null}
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
              else startLesson(null, starter, payload, null);
            }}
            disabled={!user || busy}
            placeholder={active ? "Ask a follow-up…" : "Ask anything, or pick a subject above…"}
            language={active.settings?.language ?? "en"}
            examProgramId={programId}
          />
        )}
      </main>

      {active && !sharedView && avatarVisible && (
        <TutorAvatarOverlay
          active={Boolean(active)}
          visible={avatarVisible}
          sessionId={active.id}
          mode={active.mode}
          phase={phase}
          board={currentBoard}
          messages={active.messages}
          busy={busy}
          error={streamError}
          collapsed={collapsed}
          narrationActive={narrationActive}
          narrationStatus={narrationStatus}
          narrationProgress={narrationProgress}
          narrationStepIndex={narrationStepIndex}
          narrationCaption={narrationCaption}
          narrationSource={narrationSource}
          checkpointActive={checkpointActive}
          revealedCount={revealedCount}
          pageIndex={pageIndex}
          splitFraction={splitFraction}
          splitDragging={splitDragging}
          mainRef={mainRef}
          reduceMotion={Boolean(reduceMotion)}
          voiceCallState={voiceCallState}
          onSplitChange={handleAvatarSplitChange}
          onSetCollapsed={handleAvatarCollapsedChange}
          onHide={hideAvatar}
        />
      )}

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
        onAskAboutFile={askAboutSource}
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
        onContinueLesson={
          sharedView
            ? undefined
            : () => {
                setCompleteOpen(false);
                continueLesson();
              }
        }
        continuationLinks={sharedView ? [] : completionMastery?.links ?? []}
        onOpenContinuation={
          sharedView
            ? undefined
            : (link) => {
                setCompleteOpen(false);
                navigate(link.to);
              }
        }
      />
    </div>
  );
}
