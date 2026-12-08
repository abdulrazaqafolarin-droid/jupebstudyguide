import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Check,
  Clipboard,
  Image as ImageIcon,
  Loader2,
  Send,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { TypewriterContent } from "@/components/TypewriterContent";
import { Mascot } from "@/components/companion/Mascot";
import { cn } from "@/lib/utils";

export interface WhiteboardAIMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  attachmentName?: string;
}

interface WhiteboardAIPanelProps {
  messages: WhiteboardAIMessage[];
  isLoading: boolean;
  error: string | null;
  onSend: (text: string, includeSnapshot: boolean) => void;
  onStop: () => void;
  onRetry: () => void;
  onInsertText: (text: string) => void;
  onClear: () => void;
  onClose?: () => void;
  className?: string;
}

const QUICK_ACTIONS = [
  {
    label: "Check my working",
    prompt: "Look at my whiteboard and check my working. Point out the first mistake or missing step, then ask me one question that helps me fix it myself.",
    includeSnapshot: true,
  },
  {
    label: "What comes next?",
    prompt: "Look at my whiteboard and tell me only the next step I should take. Do not solve the whole problem for me.",
    includeSnapshot: true,
  },
  {
    label: "Explain the idea",
    prompt: "Explain the concept my whiteboard is exploring. Use a simple analogy and one worked example.",
    includeSnapshot: true,
  },
  {
    label: "Give me a similar question",
    prompt: "Give me one similar practice question at the same level. Do not show the answer yet.",
    includeSnapshot: false,
  },
];

function MessageActions({
  content,
  role,
  onInsertText,
}: {
  content: string;
  role: "user" | "assistant";
  onInsertText: (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      // Clipboard access can be denied in a WebView; the text stays selectable.
    }
  };
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1 opacity-70 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
      <button
        type="button"
        onClick={copy}
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
      >
        {copied ? <Check className="h-3 w-3" /> : <Clipboard className="h-3 w-3" />}
        {copied ? "Copied" : "Copy"}
      </button>
      {role === "assistant" && (
        <button
          type="button"
          onClick={() => onInsertText(content)}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10"
          title="Add this explanation to the board as a text note"
        >
          <ArrowDownToLine className="h-3 w-3" />
          Add to board
        </button>
      )}
    </div>
  );
}

export function WhiteboardAIPanel({
  messages,
  isLoading,
  error,
  onSend,
  onStop,
  onRetry,
  onInsertText,
  onClear,
  onClose,
  className,
}: WhiteboardAIPanelProps) {
  const [input, setInput] = useState("");
  const [includeSnapshot, setIncludeSnapshot] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const reduceMotion = useReducedMotion();
  const lastPromptRef = useRef<string>("");

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTo({
      top: node.scrollHeight,
      behavior: reduceMotion || isLoading ? "auto" : "smooth",
    });
  }, [messages, isLoading, reduceMotion]);

  const submit = (text: string, snapshot = includeSnapshot) => {
    const cleaned = text.trim();
    if (!cleaned || isLoading) return;
    lastPromptRef.current = cleaned;
    onSend(cleaned, snapshot);
    setInput("");
  };

  const retry = () => {
    if (!lastPromptRef.current) {
      onRetry();
      return;
    }
    onSend(lastPromptRef.current, includeSnapshot);
  };

  return (
    <section
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/90 shadow-sm backdrop-blur-sm",
        className,
      )}
      aria-label="Kito whiteboard assistant"
    >
      <header className="flex shrink-0 items-center gap-2.5 border-b border-border/60 bg-gradient-to-r from-primary/[0.08] via-accent/[0.05] to-transparent px-3 py-2.5">
        <Mascot state={isLoading ? "thinking" : "idle"} size={34} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h2 className="truncate text-sm font-bold tracking-tight">Kito</h2>
            <span className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accent">
              Whiteboard
            </span>
          </div>
          <p className="truncate text-[10px] text-muted-foreground">
            {isLoading ? "Reading your working…" : "Sketch it. I’ll help you check it."}
          </p>
        </div>
        <button
          type="button"
          onClick={onClear}
          className="rounded-md px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
          title="Clear this conversation"
        >
          Clear
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground"
            aria-label="Close whiteboard assistant"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col justify-center py-3">
            <div className="flex items-start gap-2.5">
              <Mascot state="encouraging" size={42} />
              <div className="min-w-0 rounded-2xl rounded-tl-md border border-border/60 bg-background/70 px-3 py-2.5">
                <p className="text-xs font-semibold">Show me where you are.</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  Draw the problem, annotate a diagram, or jot down your first step. Then ask me to check the reasoning — not just the answer.
                </p>
              </div>
            </div>
            <div className="mt-3 grid gap-1.5">
              {QUICK_ACTIONS.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => submit(action.prompt, action.includeSnapshot)}
                  disabled={isLoading}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-left transition-colors hover:border-primary/30 hover:bg-primary/[0.04] disabled:opacity-50"
                >
                  <span className="text-[11px] font-medium">{action.label}</span>
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message, index) => {
            const isLast = index === messages.length - 1;
            const isAssistant = message.role === "assistant";
            return (
              <motion.div
                key={message.id}
                initial={reduceMotion ? false : { opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.18, ease: [0.23, 1, 0.32, 1] }}
                className={cn("group flex gap-2", isAssistant ? "justify-start" : "justify-end")}
              >
                {isAssistant && (
                  <Mascot state={isLoading && isLast ? "thinking" : "idle"} size={24} className="mt-1" />
                )}
                <div
                  className={cn(
                    "min-w-0 max-w-[88%] rounded-2xl px-3 py-2",
                    isAssistant
                      ? "rounded-tl-md border border-border/60 bg-background/70 text-foreground"
                      : "rounded-tr-md bg-gradient-to-br from-primary to-accent text-primary-foreground shadow-sm",
                  )}
                >
                  {message.attachmentName && (
                    <p className={cn(
                      "mb-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-medium",
                      isAssistant ? "bg-secondary text-muted-foreground" : "bg-primary-foreground/15 text-primary-foreground",
                    )}>
                      <ImageIcon className="h-2.5 w-2.5" />
                      Board snapshot
                    </p>
                  )}
                  {isAssistant ? (
                    <TypewriterContent
                      content={message.content}
                      animate={isLoading && isLast}
                      className="text-xs leading-relaxed"
                    />
                  ) : (
                    <p className="whitespace-pre-wrap text-xs leading-relaxed [overflow-wrap:anywhere]">
                      {message.content}
                    </p>
                  )}
                  {!isLoading && (
                    <MessageActions
                      content={message.content}
                      role={message.role}
                      onInsertText={onInsertText}
                    />
                  )}
                </div>
              </motion.div>
            );
          })
        )}

        {isLoading && messages[messages.length - 1]?.role === "user" && (
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Mascot state="thinking" size={22} />
            <span className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-background/60 px-2 py-1">
              <Loader2 className="h-3 w-3 animate-spin" />
              Looking at your board…
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
            <p>{error}</p>
            <button
              type="button"
              onClick={retry}
              className="mt-1.5 font-semibold underline underline-offset-2 hover:no-underline"
            >
              Try again
            </button>
          </div>
        )}
      </div>

      <form
        className="shrink-0 border-t border-border/60 bg-background/40 p-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          submit(input);
        }}
      >
        <div className="flex items-end gap-1.5">
          <button
            type="button"
            onClick={() => setIncludeSnapshot((value) => !value)}
            aria-pressed={includeSnapshot}
            aria-label={includeSnapshot ? "Board snapshot will be included" : "Board snapshot will not be included"}
            title={includeSnapshot ? "Including the board in your message" : "Sending text only"}
            className={cn(
              "mb-0.5 inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2 text-[10px] font-medium transition-colors",
              includeSnapshot
                ? "border-primary/30 bg-primary/10 text-primary"
                : "border-border bg-background/60 text-muted-foreground",
            )}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{includeSnapshot ? "Board" : "Text"}</span>
          </button>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit(input);
              }
            }}
            rows={1}
            placeholder="Ask about your working…"
            className="max-h-24 min-h-[38px] flex-1 resize-none rounded-xl border border-border/70 bg-background/70 px-2.5 py-2 text-xs leading-relaxed outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary/40 focus:ring-2 focus:ring-primary/15"
            aria-label="Message Kito about the whiteboard"
            disabled={isLoading}
          />
          {isLoading ? (
            <button
              type="button"
              onClick={onStop}
              className="mb-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-foreground text-background"
              aria-label="Stop response"
            >
              <Square className="h-3.5 w-3.5" fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="mb-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-40"
              aria-label="Send message"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
