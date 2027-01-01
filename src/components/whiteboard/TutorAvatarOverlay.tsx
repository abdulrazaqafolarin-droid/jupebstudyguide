import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { EyeOff } from "lucide-react";
import type {
  BoardLesson,
  TutorMode,
  TutorPhase,
  WhiteboardMessage,
} from "@/lib/whiteboard-tutor";
import type { StepNarrationSource } from "@/lib/lesson-narration";
import type { VoiceCallState } from "@/lib/voice-call";
import {
  avatarStatusText,
  chooseAvatarAnchor,
  planSplitAdjustment,
  rectLike,
  scrollDeltaToReveal,
  type AvatarAnchor,
  type AvatarBehavior,
  type AvatarCommand,
  type AvatarFocus,
  type AvatarGesture,
  type AvatarTarget,
  type RectLike,
} from "@/lib/avatar-director";
import {
  activeBoardNarrationTarget,
  activeNarrationRects,
  activeTranscriptNarrationTarget,
  boardContentAnchor,
  boardPhraseTarget,
  elementRect,
  findPhraseRect,
  visibleElementsWithin,
} from "@/lib/avatar-dom";
import { RutexAvatarGLB } from "./RutexAvatarGLB";

type NarrationStatus = "idle" | "loading" | "playing" | "paused" | "blocked" | "error";

interface TutorAvatarOverlayProps {
  active: boolean;
  visible: boolean;
  sessionId: string | null;
  mode: TutorMode;
  phase: TutorPhase;
  board: BoardLesson | null;
  messages: WhiteboardMessage[];
  busy: boolean;
  error: string | null;
  collapsed: boolean;
  narrationActive: boolean;
  narrationStatus: NarrationStatus;
  narrationProgress: number | null;
  narrationStepIndex: number | null;
  narrationCaption: string | null;
  /** Which surface the active voice beat belongs to: exact board read or explanation. */
  narrationSource: StepNarrationSource | null;
  checkpointActive: boolean;
  revealedCount: number;
  pageIndex: number;
  splitFraction: number;
  splitDragging: boolean;
  mainRef: RefObject<HTMLElement | null>;
  reduceMotion: boolean;
  /** Live continuous voice-call state so listening/expressions follow it. */
  voiceCallState?: VoiceCallState;
  onSplitChange: (next: number) => void;
  onSetCollapsed: (collapsed: boolean) => void;
  onHide: () => void;
}

type DirectorState = TutorAvatarOverlayProps;

interface ResolvedTarget {
  target: AvatarTarget | null;
  element: HTMLElement | null;
  highlight: RectLike | null;
  key: string;
}

interface ResizeTween {
  from: number;
  to: number;
  startedAt: number;
  duration: number;
  lastValue?: number;
}

interface ScrollTween {
  panel: "board" | "transcript";
  el: HTMLElement;
  from: number;
  to: number;
  startedAt: number;
  duration: number;
}

function behaviorForGesture(gesture: AvatarGesture, hasTarget: boolean): AvatarBehavior {
  switch (gesture) {
    case "point":
    case "write":
      return hasTarget ? "pointing" : "explaining";
    case "explain":
      return "explaining";
    case "think":
      return "thinking";
    case "celebrate":
      return "celebrating";
    case "wave":
      return "greeting";
    case "shrug":
      return "explaining";
    case "listen":
      return "listening";
    case "idle":
    default:
      return "idle";
  }
}

function rectFromTarget(target: AvatarTarget): RectLike {
  return rectLike({
    left: target.x - target.width / 2,
    top: target.y - target.height / 2,
    right: target.x + target.width / 2,
    bottom: target.y + target.height / 2,
    width: target.width,
    height: target.height,
  });
}

function roundedCommandKey(command: AvatarCommand): string {
  return JSON.stringify({
    behavior: command.behavior,
    gesture: command.gesture,
    focus: command.focus,
    status: command.status,
    speaking: Math.round(command.speaking * 20) / 20,
    resizing: command.resizing,
    scrolling: command.scrolling,
    greetKey: command.greetKey,
    anchor: {
      x: Math.round(command.anchor.x),
      y: Math.round(command.anchor.y),
      height: Math.round(command.anchor.height),
      layout: command.anchor.layout,
      side: command.anchor.side,
    },
    target: command.target
      ? {
          panel: command.target.panel,
          phrase: command.target.phrase ?? null,
          x: Math.round(command.target.x),
          y: Math.round(command.target.y),
          width: Math.round(command.target.width),
          height: Math.round(command.target.height),
        }
      : null,
    highlight: command.highlight
      ? {
          left: Math.round(command.highlight.left),
          top: Math.round(command.highlight.top),
          width: Math.round(command.highlight.width),
          height: Math.round(command.highlight.height),
        }
      : null,
  });
}

/**
 * The director layer around the 3D tutor. It reads the live lesson, DOM
 * geometry and the model's optional stage directions, then emits one safe
 * performance command per beat. The avatar never blocks the lesson, never
 * fights a student drag/scroll, and degrades to a lightweight SVG if WebGL is
 * unavailable.
 */
export function TutorAvatarOverlay(props: TutorAvatarOverlayProps) {
  const [command, setCommand] = useState<AvatarCommand | null>(null);
  const stateRef = useRef<DirectorState>(props);
  stateRef.current = props;

  const lastCommandKeyRef = useRef("");
  const lastCommandRef = useRef<AvatarCommand | null>(null);
  const lastResolveAtRef = useRef(0);
  const sessionKeyRef = useRef("");
  const processedCuesRef = useRef<Set<string>>(new Set());
  const resizeTweenRef = useRef<ResizeTween | null>(null);
  const scrollTweenRef = useRef<ScrollTween | null>(null);
  const lastUserSplitAtRef = useRef(0);
  const lastSplitRef = useRef(props.splitFraction);
  const lastAnchorSideRef = useRef<"left" | "right">("right");
  const lastAnchorRef = useRef<AvatarAnchor | null>(null);
  const greetSessionRef = useRef("");
  const greetStartedAtRef = useRef(0);
  const lastUserScrollAtRef = useRef<{ board: number; transcript: number }>({
    board: 0,
    transcript: 0,
  });

  useEffect(() => {
    if (!props.active || !props.visible) return;
    const listenTarget: EventTarget = props.mainRef.current ?? document;

    const resetSession = (sessionKey: string) => {
      sessionKeyRef.current = sessionKey;
      processedCuesRef.current.clear();
      resizeTweenRef.current = null;
      scrollTweenRef.current = null;
      lastSplitRef.current = stateRef.current.splitFraction;
      lastUserSplitAtRef.current = 0;
      lastUserScrollAtRef.current = { board: 0, transcript: 0 };
      lastAnchorRef.current = null;
    };

    const resetGreeting = (sessionId: string, now: number) => {
      if (greetSessionRef.current === sessionId) return;
      greetSessionRef.current = sessionId;
      greetStartedAtRef.current = now;
      lastAnchorSideRef.current = "right";
    };

    const onUserInteraction = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-avatar-split-handle]")) {
        if (resizeTweenRef.current) resizeTweenRef.current = null;
        lastUserSplitAtRef.current = performance.now();
        return;
      }
      const panel = target.closest("[data-avatar-board-scroll]")
        ? "board"
        : target.closest("[data-avatar-transcript-scroll]")
          ? "transcript"
          : null;
      if (!panel) return;
      lastUserScrollAtRef.current[panel] = performance.now();
      if (scrollTweenRef.current?.panel === panel) {
        scrollTweenRef.current = null;
      }
    };

    listenTarget.addEventListener("wheel", onUserInteraction, { passive: true });
    listenTarget.addEventListener("touchstart", onUserInteraction, { passive: true });
    listenTarget.addEventListener("pointerdown", onUserInteraction, { passive: true });
    listenTarget.addEventListener("keydown", onUserInteraction);

    const updateTweens = (now: number) => {
      const st = stateRef.current;
      const resize = resizeTweenRef.current;
      if (resize) {
        const progress = Math.min(1, Math.max(0, (now - resize.startedAt) / resize.duration));
        const eased = 1 - Math.pow(1 - progress, 3);
        const value = resize.from + (resize.to - resize.from) * eased;
        if (resize.lastValue === undefined || Math.abs(value - resize.lastValue) > 0.003) {
          resize.lastValue = value;
          lastSplitRef.current = value;
          st.onSplitChange(value);
        }
        if (progress >= 1) {
          resizeTweenRef.current = null;
          lastSplitRef.current = resize.to;
        }
      }
      const scroll = scrollTweenRef.current;
      if (scroll) {
        if (!scroll.el.isConnected) {
          scrollTweenRef.current = null;
        } else {
          const progress = Math.min(1, Math.max(0, (now - scroll.startedAt) / scroll.duration));
          const eased = 1 - Math.pow(1 - progress, 3);
          scroll.el.scrollTop = scroll.from + (scroll.to - scroll.from) * eased;
          if (progress >= 1) scrollTweenRef.current = null;
        }
      }
    };

    const resolve = (now: number) => {
      const st = stateRef.current;
      resetGreeting(st.sessionId ?? "lesson", now);
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const mainRect =
        elementRect(st.mainRef.current) ??
        rectLike({
          left: 0,
          top: 0,
          right: viewport.width,
          bottom: viewport.height,
          width: viewport.width,
          height: viewport.height,
        });

      const boardRoot = document.querySelector<HTMLElement>("[data-avatar-board]");
      const boardScroll = document.querySelector<HTMLElement>("[data-avatar-board-scroll]");
      const transcriptRoot = document.querySelector<HTMLElement>("[data-avatar-transcript]");
      const transcriptScroll = document.querySelector<HTMLElement>(
        "[data-avatar-transcript-scroll]",
      );
      const handleRoot = document.querySelector<HTMLElement>("[data-avatar-split-handle]");
      const handleKnob =
        handleRoot?.querySelector<HTMLElement>("[data-avatar-split-knob]") ?? handleRoot;
      const composerRoot = document.querySelector<HTMLElement>("[data-avatar-composer]");
      const checkpointEl =
        Array.from(document.querySelectorAll<HTMLElement>("[data-avatar-checkpoint]")).find(
          (element) => Boolean(elementRect(element)),
        ) ?? null;

      const boardRect = elementRect(boardRoot);
      const transcriptRect = elementRect(transcriptRoot);
      const composerRect = elementRect(composerRoot);
      const handleRect = elementRect(handleKnob) ?? elementRect(handleRoot);
      const checkpointRect = elementRect(checkpointEl);

      if (resizeTweenRef.current && !handleRoot) {
        resizeTweenRef.current = null;
      }

      const steps = st.board?.steps ?? [];
      const narrationStepIndex =
        st.narrationStepIndex != null && steps.length > 0
          ? Math.min(steps.length - 1, Math.max(0, Math.trunc(st.narrationStepIndex)))
          : null;
      const stepNarrationActive = st.narrationActive && narrationStepIndex != null;
      const answerNarrationActive = st.narrationActive && narrationStepIndex == null;
      const liveDrawing = st.mode === "live" && st.phase === "drawing";
      let activeStepIndex: number | null = null;
      if (steps.length > 0 && st.mode === "live") {
        if (narrationStepIndex != null) {
          activeStepIndex = narrationStepIndex;
        } else if (st.revealedCount > 0 && (!st.narrationActive || liveDrawing)) {
          activeStepIndex = Math.min(steps.length - 1, st.revealedCount - 1);
        }
      }
      const activeStep = activeStepIndex != null ? steps[activeStepIndex] : undefined;
      const activeStepLabel = activeStep?.label ?? null;
      const cue = activeStep?.avatar;

      const isError = Boolean(st.error) || st.phase === "error";
      const phaseThinking = st.phase === "thinking";
      const phaseStreaming = st.phase === "streaming";
      const teachingActive = st.narrationActive || liveDrawing;
      const allowCue =
        Boolean(cue) &&
        activeStepIndex != null &&
        !st.checkpointActive &&
        !isError &&
        !phaseThinking &&
        !phaseStreaming &&
        teachingActive;
      const cueKey =
        activeStepIndex != null
          ? `${st.sessionId ?? "s"}:${st.mode}:${activeStepIndex}:${cue ? JSON.stringify(cue) : "none"}`
          : `${st.sessionId ?? "s"}:${st.mode}:none`;

      let layoutChanged = false;
      if (allowCue && cue) {
        const layoutKey = `layout:${cueKey}`;
        const wantTranscript =
          cue.focus === "transcript" || cue.layout === "transcript" || cue.scroll === "transcript";
        const wantBoardOnly = cue.layout === "board";
        if (wantBoardOnly && !st.collapsed && !processedCuesRef.current.has(layoutKey)) {
          processedCuesRef.current.add(layoutKey);
          st.onSetCollapsed(true);
          layoutChanged = true;
        } else if (wantTranscript && st.collapsed && !processedCuesRef.current.has(layoutKey)) {
          processedCuesRef.current.add(layoutKey);
          st.onSetCollapsed(false);
          layoutChanged = true;
        }
      }

      if (
        allowCue &&
        cue &&
        !layoutChanged &&
        !st.collapsed &&
        (cue.split !== undefined || cue.focus === "handle" || cue.layout === "transcript")
      ) {
        const splitKey = `split:${cueKey}`;
        if (!processedCuesRef.current.has(splitKey)) {
          const desired = planSplitAdjustment({
            cueSplit: cue.split ?? (cue.layout === "transcript" ? 0.46 : null),
            focus: cue.focus ?? "board",
            behavior: "explaining",
            boardRect,
            transcriptRect,
            handleRect,
            workspaceRect: mainRect,
            currentSplit: st.splitFraction,
            collapsed: st.collapsed,
            lastUserSplitAt: lastUserSplitAtRef.current,
            now,
            reduceMotion: st.reduceMotion,
          });
          processedCuesRef.current.add(splitKey);
          if (desired !== null && !resizeTweenRef.current) {
            const distance = Math.abs(desired - st.splitFraction);
            resizeTweenRef.current = {
              from: st.splitFraction,
              to: desired,
              startedAt: now,
              duration: Math.max(420, Math.min(900, distance * 2200)),
              lastValue: undefined,
            };
          }
        }
      }

      const resolveBoardTarget = (
        stepIndex: number | null,
        phrase?: string,
      ): ResolvedTarget | null => {
        const stepEl =
          stepIndex != null
            ? boardRoot?.querySelector<HTMLElement>(`[data-avatar-step-index="${stepIndex}"]`) ?? null
            : visibleElementsWithin(boardScroll, "[data-avatar-step]")[0] ??
              boardRoot?.querySelector<HTMLElement>("[data-avatar-step]") ??
              null;
        if (stepEl) {
          const stepKey = stepEl.dataset.avatarStepIndex ?? "?";
          if (phrase) {
            const matchedPhrase = boardPhraseTarget(stepEl, phrase);
            if (matchedPhrase) {
              return {
                target: {
                  x: matchedPhrase.rect.left + matchedPhrase.rect.width / 2,
                  y: matchedPhrase.rect.top + matchedPhrase.rect.height / 2,
                  width: matchedPhrase.rect.width,
                  height: matchedPhrase.rect.height,
                  panel: "board",
                  ...(matchedPhrase.phrase ? { phrase: matchedPhrase.phrase } : {}),
                },
                element: matchedPhrase.element,
                highlight: matchedPhrase.rect,
                key: `board:step:${stepKey}:phrase:${matchedPhrase.phrase ?? phrase.trim()}`,
              };
            }
          }
          // Never search older steps for a missing phrase: pointing at an
          // earlier card at the top of the board is worse than pointing at
          // this step's own writing. Without an exact phrase, anchor on the
          // body/formula/visual instead of the header chip or whole card.
          const anchor = boardContentAnchor(stepEl);
          if (anchor) {
            return {
              target: {
                x: anchor.rect.left + anchor.rect.width / 2,
                y: anchor.rect.top + anchor.rect.height / 2,
                width: anchor.rect.width,
                height: anchor.rect.height,
                panel: "board",
              },
              element: anchor.element,
              highlight: null,
              key: `board:step:${stepKey}:anchor`,
            };
          }
          const stepRect = elementRect(stepEl);
          if (stepRect) {
            return {
              target: {
                x: stepRect.left + stepRect.width / 2,
                y: stepRect.top + stepRect.height / 2,
                width: stepRect.width,
                height: stepRect.height,
                panel: "board",
              },
              element: stepEl,
              highlight: null,
              key: `board:step:${stepKey}:card`,
            };
          }
        }
        const fallbackRect = elementRect(boardScroll) ?? boardRect ?? mainRect;
        if (!fallbackRect) return null;
        return {
          target: {
            x: fallbackRect.left + fallbackRect.width / 2,
            y: fallbackRect.top + fallbackRect.height * 0.42,
            width: fallbackRect.width,
            height: fallbackRect.height,
            panel: "board",
          },
          element: boardScroll ?? boardRoot ?? null,
          highlight: null,
          key: stepIndex != null ? `board:pending:${stepIndex}` : "board:root",
        };
      };

      const resolveActiveBoardBeatTarget = (
        stepIndex: number | null,
      ): ResolvedTarget | null => {
        if (st.narrationSource !== "board") return null;
        const scope =
          stepIndex != null
            ? boardRoot?.querySelector<HTMLElement>(`[data-avatar-step-index="${stepIndex}"]`) ?? null
            : boardRoot;
        if (!scope) return null;
        const beat = activeBoardNarrationTarget(scope);
        if (!beat) return null;
        return {
          target: {
            x: beat.rect.left + beat.rect.width / 2,
            y: beat.rect.top + beat.rect.height / 2,
            width: beat.rect.width,
            height: beat.rect.height,
            panel: "board",
            ...(beat.phrase ? { phrase: beat.phrase } : {}),
          },
          element: beat.element,
          highlight: beat.rect,
          key: `board:beat:${stepIndex ?? "?"}:${
            beat.element.getAttribute("data-board-narration-unit") ?? beat.phrase ?? ""
          }`,
        };
      };

      const resolveActiveTranscriptBeatTarget = (): ResolvedTarget | null => {
        if (!transcriptRoot) return null;
        const beat = activeTranscriptNarrationTarget(transcriptRoot);
        if (!beat) return null;
        return {
          target: {
            x: beat.rect.left + beat.rect.width / 2,
            y: beat.rect.top + beat.rect.height / 2,
            width: beat.rect.width,
            height: beat.rect.height,
            panel: "transcript",
            ...(beat.phrase ? { phrase: beat.phrase } : {}),
          },
          element: beat.element,
          highlight: beat.rect,
          key: `transcript:beat:${beat.phrase ?? ""}`,
        };
      };

      const resolveCheckpointTarget = (): ResolvedTarget | null => {
        if (!checkpointEl || !checkpointRect) return null;
        return {
          target: {
            x: checkpointRect.left + checkpointRect.width / 2,
            y: checkpointRect.top + checkpointRect.height / 2,
            width: checkpointRect.width,
            height: checkpointRect.height,
            panel: "checkpoint",
          },
          element: checkpointEl,
          highlight: checkpointRect,
          key: "checkpoint",
        };
      };

      const resolveHandleTarget = (): ResolvedTarget | null => {
        const rect = elementRect(handleKnob) ?? handleRect;
        if (!rect) return null;
        return {
          target: {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            width: rect.width,
            height: rect.height,
            panel: "handle",
          },
          element: handleKnob ?? handleRoot,
          highlight: rect,
          key: "handle",
        };
      };

      const resolveTranscriptTarget = (
        phrase?: string,
        preferError = false,
      ): ResolvedTarget | null => {
        if (!transcriptRoot) return null;
        if (preferError) {
          const errorEl = transcriptRoot.querySelector<HTMLElement>(
            "[data-avatar-transcript-error]",
          );
          const errorRect = elementRect(errorEl);
          if (errorEl && errorRect) {
            return {
              target: {
                x: errorRect.left + errorRect.width / 2,
                y: errorRect.top + errorRect.height / 2,
                width: errorRect.width,
                height: errorRect.height,
                panel: "transcript",
              },
              element: errorEl,
              highlight: errorRect,
              key: "transcript:error",
            };
          }
        }
        const messageEls = Array.from(
          transcriptRoot.querySelectorAll<HTMLElement>("[data-avatar-message]"),
        );
        const assistants = messageEls.filter(
          (element) => element.dataset.avatarMessageRole === "assistant",
        );
        // A cue phrase belongs to the current explanation. Search only the
        // latest tutor answer so an earlier message higher in the transcript
        // cannot steal the point.
        const latestAssistant = assistants[assistants.length - 1] ?? null;
        const latestMessage = messageEls[messageEls.length - 1] ?? null;
        if (phrase) {
          const searchRoot = latestAssistant ?? latestMessage;
          if (searchRoot) {
            const matchedRect = findPhraseRect(searchRoot, phrase);
            if (matchedRect) {
              return {
                target: {
                  x: matchedRect.left + matchedRect.width / 2,
                  y: matchedRect.top + matchedRect.height / 2,
                  width: matchedRect.width,
                  height: matchedRect.height,
                  panel: "transcript",
                  phrase: phrase.trim(),
                },
                element: searchRoot,
                highlight: matchedRect,
                key: `transcript:msg:${searchRoot.dataset.avatarMessageIndex ?? "?"}:${phrase.trim()}`,
              };
            }
          }
        }
        const messageEl = latestAssistant ?? latestMessage;
        if (messageEl) {
          const finalRect = elementRect(messageEl);
          if (finalRect) {
            return {
              target: {
                x: finalRect.left + finalRect.width / 2,
                y: finalRect.top + finalRect.height / 2,
                width: finalRect.width,
                height: finalRect.height,
                panel: "transcript",
              },
              element: messageEl,
              highlight: finalRect,
              key: `transcript:msg:${messageEl.dataset.avatarMessageIndex ?? "?"}`,
            };
          }
        }
        const fallbackRect = elementRect(transcriptScroll) ?? transcriptRect;
        if (!fallbackRect) return null;
        return {
          target: {
            x: fallbackRect.left + fallbackRect.width / 2,
            y: fallbackRect.top + fallbackRect.height * 0.4,
            width: fallbackRect.width,
            height: fallbackRect.height,
            panel: "transcript",
          },
          element: transcriptScroll ?? transcriptRoot,
          highlight: null,
          key: "transcript:root",
        };
      };

      const resolveComposerTarget = (): ResolvedTarget | null => {
        if (!composerRect) return null;
        return {
          target: {
            x: composerRect.left + composerRect.width / 2,
            y: composerRect.top + composerRect.height / 2,
            width: composerRect.width,
            height: composerRect.height,
            panel: "composer",
          },
          element: composerRoot,
          highlight: null,
          key: "composer",
        };
      };

      const ensureVisible = (
        panel: "board" | "transcript",
        resolved: ResolvedTarget | null,
        explicit: boolean,
      ) => {
        if (!resolved?.target || !resolved.element) return;
        const viewportEl = panel === "board" ? boardScroll : transcriptScroll;
        if (!viewportEl) return;
        const viewportRect = elementRect(viewportEl);
        if (!viewportRect) return;
        if (viewportEl.scrollHeight <= viewportEl.clientHeight + 2) return;
        const targetRect = resolved.highlight ?? rectFromTarget(resolved.target);
        const delta = scrollDeltaToReveal(
          targetRect,
          viewportRect,
          panel === "board" ? 28 : 20,
        );
        const scrollKey = explicit
          ? `scroll:cue:${cueKey}:${panel}:${resolved.key}`
          : `scroll:auto:${st.sessionId ?? "s"}:${st.mode}:${activeStepIndex ?? "none"}:${panel}:${resolved.key}`;
        if (delta === null) {
          processedCuesRef.current.add(scrollKey);
          return;
        }
        if (processedCuesRef.current.has(scrollKey)) return;
        if (scrollTweenRef.current) return;
        const lastUser = lastUserScrollAtRef.current[panel];
        if (now - lastUser < (explicit ? 2500 : 3500)) {
          processedCuesRef.current.add(scrollKey);
          return;
        }
        const maxScroll = Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight);
        const to = Math.max(0, Math.min(maxScroll, viewportEl.scrollTop + delta));
        processedCuesRef.current.add(scrollKey);
        if (Math.abs(to - viewportEl.scrollTop) < 4) return;
        scrollTweenRef.current = {
          panel,
          el: viewportEl,
          from: viewportEl.scrollTop,
          to,
          startedAt: now,
          duration: Math.max(260, Math.min(760, 220 + Math.abs(delta) * 0.9)),
        };
      };

      const narrationEnergy =
        st.narrationActive && st.narrationStatus === "playing"
          ? 1
          : st.narrationActive && st.narrationStatus === "paused"
            ? 0.25
            : 0;

      const activeElement = document.activeElement;
      const composerFocused =
        activeElement instanceof HTMLElement &&
        Boolean(activeElement.closest("[data-avatar-composer]"));
      const voiceListening = st.voiceCallState === "listening";
      const listening =
        (voiceListening &&
          !st.busy &&
          !isError &&
          !st.checkpointActive &&
          !phaseThinking &&
          !phaseStreaming) ||
        (composerFocused &&
          !st.busy &&
          !st.narrationActive &&
          !isError &&
          !st.checkpointActive &&
          !phaseThinking &&
          !phaseStreaming);
      const greetingActive =
        !st.reduceMotion &&
        !isError &&
        !st.checkpointActive &&
        !st.narrationActive &&
        !voiceListening &&
        now - greetStartedAtRef.current < 2200;

      let desiredFocus: AvatarFocus = "board";
      let desiredGesture: AvatarGesture = "idle";
      let desiredBehavior: AvatarBehavior = "idle";
      let desiredTarget: ResolvedTarget | null = null;
      let desiredHighlight: RectLike | null = null;
      let desiredSpeaking = narrationEnergy;
      let scrollPanel: "board" | "transcript" | null = null;
      let scrollTarget: ResolvedTarget | null = null;
      let explicitScroll = false;

      if (isError) {
        desiredFocus = "transcript";
        desiredGesture = "shrug";
        desiredBehavior = "error";
        desiredTarget = resolveTranscriptTarget(undefined, true) ?? resolveTranscriptTarget();
        desiredHighlight = desiredTarget?.highlight ?? null;
        desiredSpeaking = 0;
        scrollPanel = "transcript";
        scrollTarget = desiredTarget;
      } else if (st.checkpointActive) {
        desiredFocus = "checkpoint";
        desiredGesture = "point";
        desiredBehavior = "pointing";
        desiredTarget = resolveCheckpointTarget() ?? resolveBoardTarget(activeStepIndex);
        desiredHighlight = desiredTarget?.highlight ?? null;
        desiredSpeaking = narrationEnergy;
        scrollPanel = "board";
        scrollTarget = desiredTarget;
      } else if (greetingActive) {
        desiredFocus = "student";
        desiredGesture = "wave";
        desiredBehavior = "greeting";
        desiredTarget = resolveComposerTarget() ?? resolveTranscriptTarget();
        desiredHighlight = null;
        desiredSpeaking = 0;
      } else if (phaseThinking) {
        desiredFocus = "transcript";
        desiredGesture = "think";
        desiredBehavior = "thinking";
        desiredTarget = resolveTranscriptTarget() ?? resolveComposerTarget();
        desiredHighlight = null;
        desiredSpeaking = 0;
      } else if (phaseStreaming) {
        desiredFocus = "transcript";
        desiredGesture = "explain";
        desiredBehavior = "explaining";
        desiredTarget = resolveTranscriptTarget();
        desiredHighlight = null;
        desiredSpeaking = 0;
      } else if (listening) {
        desiredFocus = "student";
        desiredGesture = "listen";
        desiredBehavior = "listening";
        desiredTarget = resolveComposerTarget();
        desiredHighlight = null;
        desiredSpeaking = 0;
      } else if (allowCue && cue) {
        const boardBeat = resolveActiveBoardBeatTarget(activeStepIndex);
        if (boardBeat) {
          // The voice is reading a lit board phrase RIGHT NOW. That word is
          // the one thing the tutor must point at, regardless of the static
          // step cue or an earlier target phrase that no longer applies.
          desiredFocus = "board";
          desiredGesture = "point";
          desiredBehavior = "pointing";
          desiredTarget = boardBeat;
          desiredHighlight = boardBeat.highlight;
          desiredSpeaking = narrationEnergy;
          scrollPanel = "board";
          scrollTarget = boardBeat;
        } else {
          desiredFocus = cue.focus === "both" ? "both" : cue.focus ?? "board";
          desiredGesture =
            cue.gesture ??
            (desiredFocus === "transcript"
              ? cue.target
                ? "point"
                : "explain"
              : desiredFocus === "handle"
                ? "write"
                : "point");
          if (desiredFocus === "transcript") {
            desiredTarget = resolveTranscriptTarget(cue.target);
          } else if (desiredFocus === "handle") {
            desiredTarget = resolveHandleTarget();
          } else if (desiredFocus === "checkpoint") {
            desiredTarget =
              resolveCheckpointTarget() ?? resolveBoardTarget(activeStepIndex, cue.target);
          } else {
            desiredTarget = resolveBoardTarget(activeStepIndex, cue.target);
          }
          desiredBehavior = behaviorForGesture(desiredGesture, Boolean(desiredTarget?.target));
          desiredHighlight = desiredTarget?.highlight ?? null;
          desiredSpeaking = narrationEnergy;

          if (cue.scroll) {
            explicitScroll = true;
            scrollPanel = cue.scroll;
            scrollTarget =
              cue.scroll === "transcript"
                ? resolveTranscriptTarget(desiredFocus === "transcript" ? cue.target : undefined)
                : resolveBoardTarget(
                    activeStepIndex,
                    desiredFocus === "board" || desiredFocus === "both"
                      ? cue.target
                      : undefined,
                  );
          } else if (desiredFocus === "transcript") {
            scrollPanel = "transcript";
            scrollTarget = desiredTarget;
          } else if (desiredFocus === "board" || desiredFocus === "both") {
            scrollPanel = "board";
            scrollTarget = desiredTarget;
          }
        }
      } else if (stepNarrationActive || liveDrawing) {
        const boardBeat = resolveActiveBoardBeatTarget(activeStepIndex);
        desiredFocus = "board";
        desiredGesture = "point";
        desiredTarget = boardBeat ?? resolveBoardTarget(activeStepIndex);
        desiredBehavior = behaviorForGesture("point", Boolean(desiredTarget?.target));
        desiredHighlight = boardBeat?.highlight ?? null;
        desiredSpeaking = narrationEnergy;
        scrollPanel = "board";
        scrollTarget = desiredTarget;
      } else if (answerNarrationActive) {
        const activeTranscript = resolveActiveTranscriptBeatTarget();
        desiredFocus = "transcript";
        desiredGesture = activeTranscript?.target.phrase ? "point" : "explain";
        desiredTarget = activeTranscript ?? resolveTranscriptTarget();
        desiredBehavior = behaviorForGesture(desiredGesture, Boolean(desiredTarget?.target));
        desiredHighlight = desiredTarget?.highlight ?? null;
        desiredSpeaking = narrationEnergy;
        scrollPanel = "transcript";
        scrollTarget = desiredTarget;
      } else if (st.board) {
        desiredFocus = "board";
        desiredGesture = "idle";
        desiredBehavior = "idle";
        desiredTarget = resolveBoardTarget(activeStepIndex);
        desiredHighlight = null;
        desiredSpeaking = 0;
      } else {
        desiredFocus = "transcript";
        desiredGesture = "idle";
        desiredBehavior = "idle";
        desiredTarget = resolveTranscriptTarget();
        desiredHighlight = null;
        desiredSpeaking = 0;
      }

      if (scrollPanel && scrollTarget) {
        ensureVisible(scrollPanel, scrollTarget, explicitScroll);
      }

      const resizing = Boolean(resizeTweenRef.current);
      const scrolling = Boolean(scrollTweenRef.current);
      let finalFocus = desiredFocus;
      let finalBehavior = desiredBehavior;
      let finalGesture = desiredGesture;
      let finalTarget = desiredTarget?.target ?? null;
      let finalHighlight = desiredHighlight;
      let finalSpeaking = desiredSpeaking;
      let finalStatus = "";

      if (resizing) {
        const handleResolved = resolveHandleTarget();
        finalFocus = "handle";
        finalBehavior = "resizing";
        finalGesture = "write";
        finalTarget = handleResolved?.target ?? null;
        finalHighlight = handleResolved?.highlight ?? null;
        finalSpeaking = narrationEnergy;
        finalStatus = avatarStatusText({
          behavior: "resizing",
          focus: "handle",
          mode: st.mode,
        });
      } else if (scrolling && scrollTarget?.target) {
        finalFocus =
          scrollPanel === "transcript"
            ? "transcript"
            : scrollTarget.target.panel === "checkpoint"
              ? "checkpoint"
              : "board";
        finalBehavior = "scrolling";
        finalGesture = "point";
        finalTarget = scrollTarget.target;
        finalHighlight = scrollTarget.highlight;
        finalSpeaking = narrationEnergy;
        finalStatus = avatarStatusText({
          behavior: "scrolling",
          focus: finalFocus,
          stepLabel: activeStepLabel,
          targetPhrase: finalTarget.phrase ?? null,
          stepNumber: activeStepIndex != null ? activeStepIndex + 1 : null,
          mode: st.mode,
        });
      } else {
        if (finalBehavior === "error") {
          finalStatus = avatarStatusText({
            behavior: "error",
            focus: finalFocus,
            mode: st.mode,
            error: true,
          });
          finalHighlight = null;
        } else if (finalBehavior === "thinking") {
          finalStatus = avatarStatusText({
            behavior: "thinking",
            focus: finalFocus,
            mode: st.mode,
          });
          finalHighlight = null;
        } else if (finalBehavior === "listening") {
          finalStatus = "Listening — ask me anything";
          finalHighlight = null;
        } else if (phaseStreaming && finalBehavior === "explaining") {
          finalStatus = "Writing the explanation";
          finalHighlight = null;
        } else if (finalGesture === "shrug" && finalBehavior === "explaining") {
          finalStatus = "Let's look at this another way";
        } else {
          finalStatus = avatarStatusText({
            behavior: finalBehavior,
            focus: finalFocus,
            stepLabel: activeStepLabel,
            targetPhrase: finalTarget?.phrase ?? null,
            stepNumber: activeStepIndex != null ? activeStepIndex + 1 : null,
            checkpoint: st.checkpointActive,
            mode: st.mode,
          });
        }
        if (
          finalBehavior === "idle" ||
          finalBehavior === "thinking" ||
          finalBehavior === "listening"
        ) {
          finalHighlight = null;
        }
      }

      const avoidRects = activeNarrationRects();
      const anchor = chooseAvatarAnchor({
        viewport,
        main: mainRect,
        target: finalTarget ? { x: finalTarget.x, y: finalTarget.y } : null,
        focus: finalFocus,
        behavior: finalBehavior,
        handle: handleRect,
        composer: composerRect,
        collapsed: st.collapsed,
        currentSide: lastAnchorSideRef.current,
        sideHysteresis: 520,
        avoid: avoidRects,
        previous: lastAnchorRef.current,
      });
      lastAnchorSideRef.current = anchor.side;
      lastAnchorRef.current = anchor;

      const nextCommand: AvatarCommand = {
        behavior: finalBehavior,
        gesture: finalGesture,
        focus: finalFocus,
        target: finalTarget,
        anchor,
        speaking: finalSpeaking,
        resizing,
        scrolling,
        status: finalStatus,
        highlight: finalHighlight,
        greetKey: `${st.sessionId ?? "lesson"}`,
      };
      const key = roundedCommandKey(nextCommand);
      if (key !== lastCommandKeyRef.current) {
        lastCommandKeyRef.current = key;
        lastCommandRef.current = nextCommand;
        setCommand(nextCommand);
      }
    };

    let raf = 0;
    const tick = (now: number) => {
      raf = window.requestAnimationFrame(tick);
      const st = stateRef.current;
      const sessionKey = `${st.sessionId ?? "none"}:${st.board?.steps.length ?? 0}:${st.mode}`;
      if (sessionKey !== sessionKeyRef.current) resetSession(sessionKey);

      if (st.splitDragging) lastUserSplitAtRef.current = now;
      if (
        !resizeTweenRef.current &&
        Math.abs(st.splitFraction - lastSplitRef.current) > 0.006
      ) {
        lastUserSplitAtRef.current = now;
        lastSplitRef.current = st.splitFraction;
      }
      updateTweens(now);
      if (now - lastResolveAtRef.current >= 90 || !lastCommandRef.current) {
        lastResolveAtRef.current = now;
        resolve(now);
      }
    };

    const initialNow = performance.now();
    const initialSessionKey = `${stateRef.current.sessionId ?? "none"}:${
      stateRef.current.board?.steps.length ?? 0
    }:${stateRef.current.mode}`;
    resetSession(initialSessionKey);
    resolve(initialNow);
    raf = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(raf);
      listenTarget.removeEventListener("wheel", onUserInteraction);
      listenTarget.removeEventListener("touchstart", onUserInteraction);
      listenTarget.removeEventListener("pointerdown", onUserInteraction);
      listenTarget.removeEventListener("keydown", onUserInteraction);
    };
  }, [props.active, props.visible, props.mainRef]);

  if (!command) return null;

  const ringPadding =
    command.target?.panel === "handle" ? 4 : command.target?.phrase ? 3 : 4;
  const ringRadius =
    command.target?.panel === "handle"
      ? 999
      : command.target?.panel === "checkpoint"
        ? 18
        : command.target?.panel === "board" && !command.target.phrase
          ? 14
          : 9;
  const ringStyle = command.highlight
    ? {
        left: command.highlight.left - ringPadding,
        top: command.highlight.top - ringPadding,
        width: command.highlight.width + ringPadding * 2,
        height: command.highlight.height + ringPadding * 2,
        borderRadius: ringRadius,
        opacity: 1,
      }
    : { opacity: 0 };

  const pillLeft = Math.min(
    Math.max(command.anchor.x, 112),
    Math.max(112, window.innerWidth - 112),
  );
  const pillTop = Math.max(
    58,
    command.anchor.y - command.anchor.height - 38,
  );

  return (
    <div
      className="pointer-events-none fixed inset-0 z-30 overflow-hidden"
      data-tutor-avatar-overlay=""
      data-avatar-behavior={command.behavior}
      data-avatar-gesture={command.gesture}
      data-avatar-focus={command.focus}
      data-avatar-status={command.status}
      data-avatar-target={
        command.target
          ? `${command.target.panel}:${command.target.phrase ?? ""}`
          : ""
      }
      data-avatar-resizing={command.resizing ? "true" : "false"}
      data-avatar-scrolling={command.scrolling ? "true" : "false"}
      data-avatar-speaking={command.speaking > 0 ? "true" : "false"}
      data-avatar-anchor-x={command.anchor.x}
      data-avatar-anchor-y={command.anchor.y}
      data-avatar-layout={command.anchor.layout}
      data-avatar-voice-call={props.voiceCallState ?? "idle"}
    >
      <div
        data-avatar-focus-ring=""
        aria-hidden="true"
        className="absolute border-2 border-primary/65 bg-primary/[0.06] shadow-[0_0_0_4px_hsl(var(--primary)/0.1),0_0_26px_hsl(var(--primary)/0.22)] transition-[left,top,width,height,opacity,border-radius] duration-200 ease-out"
        style={ringStyle}
      />

      <RutexAvatarGLB
        command={command}
        active={props.active && props.visible}
        reduceMotion={props.reduceMotion}
      />

      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto absolute flex max-w-[200px] items-center gap-1 rounded-full border border-border/60 bg-card/90 py-0.5 pl-2.5 pr-0.5 text-[10px] font-medium text-foreground/85 shadow-sm backdrop-blur-md transition-[left,top] duration-200 ease-out sm:max-w-[230px]"
        style={{
          left: pillLeft,
          top: pillTop,
          transform: "translateX(-50%)",
        }}
      >
        <span className="truncate" data-avatar-status-text="">
          {command.status}
        </span>
        <button
          type="button"
          onClick={props.onHide}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label="Hide the 3D tutor"
          title="Hide the 3D tutor"
        >
          <EyeOff className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
