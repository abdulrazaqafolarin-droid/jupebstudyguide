import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Gauge, ImageIcon, RotateCcw, Sparkles, Square, Volume2 } from "lucide-react";
import { MathRenderer } from "@/components/MathRenderer";
import { cn } from "@/lib/utils";
import { narrationWordIndex, narrationWordTokens, type StepNarrationSource } from "@/lib/lesson-narration";
import {
  extractLessonText,
  type TutorPhase,
  type WhiteboardMessage,
} from "@/lib/whiteboard-tutor";
import type { BoardNarrationStatus } from "./LessonBoard";
import { SpokenTranscript } from "./SpokenTranscript";
import { TutorOrb, type TutorOrbState } from "./TutorOrb";

const RICH_HIGHLIGHT_NAME = "tutor-word";
let activeRichHighlight: unknown = null;

interface HighlightApi {
  registry: {
    set: (name: string, highlight: unknown) => void;
    delete: (name: string) => void;
  };
  HighlightCtor: new (...ranges: Range[]) => unknown;
}

function getHighlightApi(): HighlightApi | null {
  if (typeof CSS === "undefined") return null;
  const registry = (CSS as unknown as { highlights?: HighlightApi["registry"] }).highlights;
  const HighlightCtor = (globalThis as unknown as { Highlight?: HighlightApi["HighlightCtor"] })
    .Highlight;
  return registry && HighlightCtor ? { registry, HighlightCtor } : null;
}

function paintRichHighlight(range: Range | null): unknown | null {
  const api = getHighlightApi();
  if (!api) return null;
  if (!range) {
    api.registry.delete(RICH_HIGHLIGHT_NAME);
    activeRichHighlight = null;
    return null;
  }
  const highlight = new api.HighlightCtor(range);
  api.registry.set(RICH_HIGHLIGHT_NAME, highlight);
  activeRichHighlight = highlight;
  return highlight;
}

function clearRichHighlight(owned: unknown) {
  if (activeRichHighlight !== owned) return;
  getHighlightApi()?.registry.delete(RICH_HIGHLIGHT_NAME);
  activeRichHighlight = null;
}

/**
 * A rich markdown/LaTeX reply still gets word-by-word narration highlighting
 * in supporting browsers via the CSS Custom Highlight API. This covers notes
 * lessons and saved rich transcripts without splitting KaTeX markup.
 */
function RichTranscriptMessage({
  content,
  active,
  progress,
}: {
  content: string;
  active: boolean;
  progress: number | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rangesRef = useRef<Range[]>([]);
  const ownedHighlightRef = useRef<unknown>(null);
  const lastWordRef = useRef(-1);
  const hasProgress = progress != null;

  useEffect(() => {
    const container = containerRef.current;
    const ranges: Range[] = [];
    lastWordRef.current = -1;
    if (active && hasProgress && container && getHighlightApi()) {
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode() as Text | null;
      while (node) {
        const parent = node.parentElement;
        if (parent && !parent.closest(".katex-mathml")) {
          const style = typeof window.getComputedStyle === "function"
            ? window.getComputedStyle(parent)
            : null;
          const visible = !style || (style.display !== "none" && style.visibility !== "hidden");
          if (visible) {
            const pattern = /\S+/g;
            let match: RegExpExecArray | null;
            while ((match = pattern.exec(node.data)) !== null) {
              const range = document.createRange();
              range.setStart(node, match.index);
              range.setEnd(node, match.index + match[0].length);
              ranges.push(range);
            }
          }
        }
        node = walker.nextNode() as Text | null;
      }
    }
    rangesRef.current = ranges;
    return () => {
      rangesRef.current = [];
      lastWordRef.current = -1;
      clearRichHighlight(ownedHighlightRef.current);
      ownedHighlightRef.current = null;
    };
  }, [active, content, hasProgress]);

  useEffect(() => {
    if (!active || progress == null) return;
    const ranges = rangesRef.current;
    if (!ranges.length) return;
    const tokens = narrationWordTokens(ranges.map((range) => range.toString()).join(" "));
    const index = narrationWordIndex(tokens, progress);
    if (index === lastWordRef.current) return;
    clearRichHighlight(ownedHighlightRef.current);
    ownedHighlightRef.current = paintRichHighlight(index >= 0 ? ranges[index] : null);
    lastWordRef.current = index;

    // Follow the spoken word when a long notes transcript overflows its card.
    const range = index >= 0 ? ranges[index] : null;
    if (!range) return;
    const follow = () => {
      const scroller = containerRef.current?.closest(
        "[data-avatar-transcript-scroll]",
      ) as HTMLElement | null;
      if (!scroller || typeof scroller.getBoundingClientRect !== "function") return;
      const box = scroller.getBoundingClientRect();
      const rect = range.getBoundingClientRect();
      if (box.height <= 0 || rect.height <= 0) return;
      const margin = 10;
      if (rect.top >= box.top + margin && rect.bottom <= box.bottom - margin) return;
      if (typeof scroller.scrollTo !== "function") return;
      scroller.scrollTo({
        top: Math.max(0, scroller.scrollTop + (rect.top - box.top) - box.height * 0.38),
        behavior: "auto",
      });
    };
    // The transcript pins itself to the bottom when a message lands. Defer one
    // frame so this first highlighted word is not scrolled away underneath it.
    if (typeof window.requestAnimationFrame === "function") {
      const frame = window.requestAnimationFrame(follow);
      return () => window.cancelAnimationFrame(frame);
    }
    follow();
  }, [active, content, progress]);

  return (
    <div ref={containerRef} data-rich-transcript="">
      <MathRenderer
        content={content}
        className="text-[13px] leading-relaxed text-foreground/90"
      />
    </div>
  );
}

const ORB_BY_PHASE: Record<TutorPhase, TutorOrbState> = {
  idle: "idle",
  thinking: "thinking",
  streaming: "speaking",
  drawing: "drawing",
  ready: "idle",
  error: "error",
};

const STATUS_BY_PHASE: Record<TutorPhase, string> = {
  idle: "Ready when you are",
  thinking: "Thinking about it",
  streaming: "Explaining",
  drawing: "Drawing the lesson",
  ready: "Lesson on the board",
  error: "Something went wrong",
};

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1" aria-label="Tutor is writing">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60"
          style={{ animationDelay: `${index * 140}ms` }}
        />
      ))}
    </span>
  );
}

interface TranscriptPanelProps {
  messages: WhiteboardMessage[];
  phase: TutorPhase;
  error: string | null;
  collapsed: boolean;
  onToggle: () => void;
  onStop: () => void;
  onRetry: () => void;
  /** Hide the panel entirely on the launcher. */
  hidden?: boolean;
  /** A reply without a board should not claim the board is ready. */
  hasBoard?: boolean;
  /** Narration is playing, so the stop control should also stop the voice. */
  narrationActive?: boolean;
  narrationStatus?: BoardNarrationStatus;
  narrationProgress?: number | null;
  narrationStepIndex?: number | null;
  /** Which surface the current spoken beat is highlighting. */
  narrationSource?: StepNarrationSource | null;
  narrationSpeed?: number;
  onNarrationSpeed?: () => void;
  onResumeNarration?: () => void;
  /**
   * Live board steps revealed so far. When set, the latest spoken transcript
   * unfolds in step with the board even while the voice is muted or between
   * beats, so future steps never spoil the lesson.
   */
  revealedStepCount?: number | null;
  onStopNarration?: () => void;
  /** Student-paced continuation: next idea after the lesson lands. */
  onContinueLesson?: () => void;
  /** Split-screen mode: fill the height the splitter hands over. */
  fillHeight?: boolean;
}

/**
 * A compact, glass transcript. The board carries the lesson; this panel is the
 * tutor's voice — streamed markdown with LaTeX, stop/retry, and nothing else
 * competing for attention.
 */
export function TranscriptPanel({
  messages,
  phase,
  error,
  collapsed,
  onToggle,
  onStop,
  onRetry,
  hidden = false,
  hasBoard = true,
  narrationActive = false,
  narrationStatus = "idle",
  narrationProgress = null,
  narrationStepIndex = null,
  narrationSource = null,
  narrationSpeed = 1,
  onNarrationSpeed,
  onResumeNarration,
  revealedStepCount = null,
  onStopNarration,
  onContinueLesson,
  fillHeight = false,
}: TranscriptPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const busy = phase === "thinking" || phase === "streaming";
  const lastAssistantIndex = messages.reduce(
    (last, message, index) => (message.role === "assistant" ? index : last),
    -1,
  );
  const narrationHighlightOn =
    narrationActive &&
    narrationStatus !== "loading" &&
    narrationStatus !== "blocked" &&
    narrationStatus !== "error" &&
    narrationProgress != null;
  // Keep the guided transcript message selected even while the voice is still
  // loading, paused or blocked: the board is already on that step, so the
  // transcript should be too.
  const narrationMessageIndex = !narrationActive
    ? -1
    : narrationStepIndex != null
      ? messages.reduce(
          (found, message, index) =>
            index <= lastAssistantIndex &&
            message.role === "assistant" &&
            message.spokenTranscript &&
            typeof message.narrationStartStep === "number" &&
            narrationStepIndex >= message.narrationStartStep
              ? index
              : found,
          -1,
        )
      : narrationHighlightOn
        ? lastAssistantIndex
        : -1;
  const narrationGuideMessage =
    narrationMessageIndex >= 0 ? messages[narrationMessageIndex] : null;
  const narrationGuideStart =
    typeof narrationGuideMessage?.narrationStartStep === "number"
      ? narrationGuideMessage.narrationStartStep
      : null;
  const narrationLocalStep =
    narrationStepIndex != null && narrationGuideStart != null
      ? Math.max(0, narrationStepIndex - narrationGuideStart)
      : null;
  const narrationGuideLabels = narrationGuideMessage?.narrationStepLabels;
  const narrationSubtitle = (() => {
    if (!narrationActive || busy) {
      if (phase === "error") return STATUS_BY_PHASE[phase];
      if (phase === "ready" && !hasBoard) return "No board this time";
      return STATUS_BY_PHASE[phase];
    }
    if (narrationStatus === "loading") return "Getting the voice ready";
    if (narrationStatus === "blocked") return "Sound is off — tap to hear";
    if (narrationStatus === "paused") return "Paused — pick up here";
    if (narrationStatus === "error") return "Voice unavailable — reading on";
    if (narrationLocalStep != null && narrationGuideLabels?.length) {
      const stepNumber = Math.min(narrationGuideLabels.length - 1, narrationLocalStep);
      const label = narrationGuideLabels[stepNumber]?.trim();
      return label
        ? `Step ${stepNumber + 1} of ${narrationGuideLabels.length} · ${label}`
        : `Step ${stepNumber + 1} of ${narrationGuideLabels.length}`;
    }
    return "Explaining";
  })();

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const onScroll = () => {
      setAtBottom(node.scrollHeight - node.scrollTop - node.clientHeight < 64);
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => node.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!atBottom || collapsed || narrationActive) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, atBottom, collapsed, phase, narrationActive]);

  if (hidden) return null;

  return (
    <section
      data-avatar-transcript=""
      className={cn(
        "glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl border-border/60",
        fillHeight ? "min-h-0 flex-1 basis-0" : "shrink-0",
      )}
      aria-label="Tutor transcript"
    >
      <div className="flex items-center gap-2.5 px-3 py-2">
        <TutorOrb
          size={30}
          state={narrationActive && !busy ? "speaking" : ORB_BY_PHASE[phase]}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight">Rutex tutor</p>
          <p
            className={cn(
              "truncate text-[10.5px] leading-tight",
              phase === "error" ? "text-destructive" : "text-muted-foreground",
            )}
            aria-live="polite"
          >
            {narrationSubtitle}
          </p>
        </div>

        {onNarrationSpeed && (
          <button
            type="button"
            onClick={onNarrationSpeed}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border/60 px-2 text-[10px] font-semibold tabular-nums text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            aria-label={`Change narration speed, currently ${narrationSpeed} times`}
            title="Change speed"
          >
            <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
            {narrationSpeed}x
          </button>
        )}

        {narrationStatus === "blocked" && onResumeNarration && (
          <button
            type="button"
            onClick={onResumeNarration}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-primary transition-colors hover:bg-primary/10"
            aria-label="Turn on sound"
            title="Turn on sound"
          >
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        {(busy || narrationActive) && (
          <button
            type="button"
            onClick={narrationActive && !busy && onStopNarration ? onStopNarration : onStop}
            className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            aria-label={narrationActive && !busy ? "Stop the narration" : "Stop the tutor"}
            title={narrationActive && !busy ? "Stop voice" : "Stop"}
          >
            <Square className="h-3.5 w-3.5 fill-current" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggle}
          className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label={collapsed ? "Expand transcript" : "Collapse transcript"}
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
      </div>

      {!collapsed && (
        <div
          ref={scrollRef}
          data-avatar-transcript-scroll=""
          className={cn(
            "mx-auto min-h-[46px] w-full max-w-2xl space-y-2.5 overflow-y-auto overscroll-contain px-3 pb-2.5 pt-0.5",
            fillHeight ? "min-h-0 flex-1" : "max-h-[23dvh]",
          )}
        >
          {messages.length === 0 && !busy && !error && (
            <p className="py-2 text-center text-xs text-muted-foreground">
              Ask a question and the explanation will appear here while the board fills in.
            </p>
          )}

          {messages.map((message, index) => {
            if (message.role === "user") {
              return (
                <div
                key={message.id}
                data-avatar-message=""
                data-avatar-message-index={index}
                data-avatar-message-role="user"
                className="flex justify-end"
              >
                  <div className="max-w-[86%] rounded-2xl rounded-br-md bg-primary px-3 py-1.5 text-[13px] leading-snug text-primary-foreground shadow-sm">
                    {message.content}
                    {message.attachmentName && (
                      <span className="mt-1 flex items-center gap-1 text-[10px] text-primary-foreground/80">
                        <ImageIcon className="h-3 w-3" />
                        {message.attachmentName}
                      </span>
                    )}
                  </div>
                </div>
              );
            }

            const visible = extractLessonText(message.content).trim();
            const isLast = index === lastAssistantIndex;
            if (!visible && !(isLast && busy)) return null;
            const ownsNarration = index === narrationMessageIndex;
            const narrating = ownsNarration && narrationHighlightOn;
            const voiceParagraph =
              ownsNarration &&
              narrationStepIndex != null &&
              typeof message.narrationStartStep === "number"
                ? Math.max(0, narrationStepIndex - message.narrationStartStep)
                : null;
            // Only the latest live turn unfolds with the board; earlier turns
            // are history and stay fully readable.
            const boardParagraph =
              message.spokenTranscript &&
              isLast &&
              revealedStepCount != null &&
              typeof message.narrationStartStep === "number"
                ? Math.max(0, revealedStepCount - 1 - message.narrationStartStep)
                : null;
            const revealThroughParagraph = message.spokenTranscript
              ? boardParagraph != null
                ? voiceParagraph != null
                  ? Math.max(boardParagraph, voiceParagraph)
                  : boardParagraph
                : voiceParagraph
              : null;

            return (
              <div
                key={message.id}
                data-avatar-message=""
                data-avatar-message-index={index}
                data-avatar-message-role="assistant"
                className="pr-2"
              >
                {visible ? (
                  message.spokenTranscript ? (
                    <SpokenTranscript
                      text={visible}
                      activeParagraph={voiceParagraph}
                      active={narrating}
                      progress={narrating ? narrationProgress : null}
                      suppressHighlight={narrationSource === "board"}
                      revealThroughParagraph={revealThroughParagraph}
                      stepLabels={message.narrationStepLabels}
                    />
                  ) : (
                    <RichTranscriptMessage
                      content={visible}
                      active={narrating}
                      progress={narrating ? narrationProgress : null}
                    />
                  )
                ) : (
                  <TypingDots />
                )}
                {message.grounding?.references?.length ? (
                  <div
                    data-avatar-grounding=""
                    className="mt-1.5 flex flex-wrap gap-1"
                    aria-label="Lesson sources used for this reply"
                  >
                    {message.grounding.references.map((reference) => (
                      <span
                        key={`${reference.kind}:${reference.label}`}
                        title={reference.kind === "textbook" ? "Verified textbook grounding" : "Verified past-question metadata"}
                        className="max-w-full truncate rounded-full border border-border/60 bg-background/55 px-2 py-0.5 text-[9px] font-medium text-muted-foreground"
                      >
                        {reference.kind === "textbook" ? "Textbook" : "Past question"} · {reference.label}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}

          {error && (
            <div
              data-avatar-transcript-error=""
              className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2"
            >
              <p className="text-xs leading-relaxed text-destructive">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-3 py-1 text-[11px] font-semibold text-destructive transition-transform active:scale-95"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}

          {onContinueLesson && hasBoard && phase === "ready" && messages.length > 0 && (
            <div className="flex justify-center pb-1 pt-0.5">
              <button
                type="button"
                onClick={onContinueLesson}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/[0.07] px-3.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/15"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Keep teaching
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
