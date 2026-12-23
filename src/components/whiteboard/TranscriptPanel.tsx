import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ImageIcon, RotateCcw, Sparkles, Square } from "lucide-react";
import { MathRenderer } from "@/components/MathRenderer";
import { cn } from "@/lib/utils";
import {
  extractLessonText,
  type TutorPhase,
  type WhiteboardMessage,
} from "@/lib/whiteboard-tutor";
import { TutorOrb, type TutorOrbState } from "./TutorOrb";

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
    if (!atBottom || collapsed) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, atBottom, collapsed, phase]);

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
            {narrationActive && !busy
              ? "Explaining"
              : phase === "ready" && !hasBoard
                ? "No board this time"
                : STATUS_BY_PHASE[phase]}
          </p>
        </div>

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

            return (
              <div
                key={message.id}
                data-avatar-message=""
                data-avatar-message-index={index}
                data-avatar-message-role="assistant"
                className="pr-2"
              >
                {visible ? (
                  <MathRenderer
                    content={visible}
                    className="text-[13px] leading-relaxed text-foreground/90"
                  />
                ) : (
                  <TypingDots />
                )}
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
