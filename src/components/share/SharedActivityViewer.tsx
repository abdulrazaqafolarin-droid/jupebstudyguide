import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  Maximize2,
  Send,
  Sparkles,
  Square,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { UserAvatar } from "@/components/UserAvatar";
import { QuestionPrompt } from "@/components/QuestionPrompt";
import { QuestionMath } from "@/components/QuestionMath";
import { ExplanationImages } from "@/components/ExplanationImages";
import { QuestionOptions } from "@/components/study-past-questions/QuestionOptions";
import { TypewriterContent } from "@/components/TypewriterContent";
import { Textarea } from "@/components/ui/textarea";
import { streamChat, type AIChatMessage } from "@/lib/ai-service";
import { TUTOR_SYSTEM_PROMPT } from "@/lib/prompts";
import { JAMB_TUTOR_PROMPT } from "@/lib/jamb-prompts";
import {
  loadSharedActivityChat,
  saveSharedActivityChatMessage,
  type SharedActivityQuestion,
  type SharedActivitySnapshot,
  type SharedChatMessage,
} from "@/lib/shared-activity";
import { cn } from "@/lib/utils";

interface SharedActivityViewerProps {
  snapshot: SharedActivitySnapshot;
  activityId?: string;
  compact?: boolean;
  onExpand?: () => void;
  className?: string;
  /** Bump to reload the viewer's private AI thread after another view updates it. */
  revision?: number;
}

interface ActiveSharedStream {
  controller: AbortController;
  activityId: string;
  viewerId: string;
  questionId: string;
  assistantText: string;
}

function persistSharedReply(
  stream: Pick<ActiveSharedStream, "activityId" | "viewerId" | "questionId">,
  text: string,
  notify: boolean,
): void {
  const finalText = text.trim();
  if (!finalText) return;
  void saveSharedActivityChatMessage({
    activityId: stream.activityId,
    viewerId: stream.viewerId,
    questionId: stream.questionId,
    role: "assistant",
    content: finalText,
  }).catch((error) => {
    console.warn("[SharedActivityViewer] Could not save private reply:", error);
    if (notify) toast.error("The AI reply could not be saved to your private thread.");
  });
}

function buildQuestionSystemPrompt(
  snapshot: SharedActivitySnapshot,
  question: SharedActivityQuestion,
): string {
  const basePrompt = snapshot.examProgramId === "jamb" ? JAMB_TUTOR_PROMPT : TUTOR_SYSTEM_PROMPT;
  const selected = question.selectedAnswer
    ? `\nThe sharer selected: ${question.selectedAnswer}`
    : "\nThe sharer did not attempt this question.";
  const result = question.isCorrect === true
    ? " (correct)"
    : question.isCorrect === false
      ? " (incorrect)"
      : "";
  const correct = question.correctAnswer
    ? `\nCorrect answer from the shared session: ${question.correctAnswer}`
    : "";
  const explanation = question.explanation
    ? `\nShared explanation: ${question.explanation}`
    : "";
  const guide = question.answerGuide
    ? `\nShared answer guide: ${question.answerGuide}`
    : "";

  return `${basePrompt}

You are helping a viewer continue a conversation about a past question that was shared with them on Rutex. The original sharer's completed work is context only. This viewer's new messages are private to them and must never be described as changing the sharer's work or another viewer's thread.

--- Shared Question ---
Programme: ${snapshot.examProgramId.toUpperCase()}
Subject: ${question.subject}
Year: ${question.year}
${question.topic ? `Topic: ${question.topic}` : ""}
Question: ${question.prompt}
${question.options?.length ? `Options: ${JSON.stringify(question.options)}` : ""}${selected}${result}${correct}${explanation}${guide}

Teach clearly, use the correct answer only when it is supplied above, and invite follow-up questions.`;
}

function ChatBubble({
  role,
  content,
  streaming = false,
}: {
  role: "user" | "assistant";
  content: string;
  streaming?: boolean;
}) {
  const isUser = role === "user";
  return (
    <div className={cn("flex w-full gap-2", isUser ? "justify-end" : "justify-start")}>
      {!isUser && (
        <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/20">
          <Bot className="h-3.5 w-3.5 text-primary" />
        </div>
      )}
      <div
        className={cn(
          "max-w-[86%] rounded-2xl px-3 py-2 text-xs leading-relaxed",
          isUser
            ? "bg-primary text-primary-foreground"
            : "border border-border/60 bg-background/80 text-foreground",
        )}
      >
        {isUser ? (
          <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{content}</p>
        ) : streaming ? (
          <TypewriterContent content={content} animate className="text-xs leading-relaxed" />
        ) : (
          <div className="prose prose-sm max-w-none break-words [overflow-wrap:anywhere] dark:prose-invert">
            <TypewriterContent content={content} animate={false} className="text-xs leading-relaxed" />
          </div>
        )}
        {!content && streaming && (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary/60" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary/60 [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary/60 [animation-delay:300ms]" />
          </span>
        )}
      </div>
    </div>
  );
}

export function SharedActivityViewer({
  snapshot,
  activityId,
  compact = false,
  onExpand,
  className,
  revision = 0,
}: SharedActivityViewerProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [index, setIndex] = useState(0);
  const [showAI, setShowAI] = useState(false);
  const [continuation, setContinuation] = useState<SharedChatMessage[]>([]);
  const [loadingContinuation, setLoadingContinuation] = useState(false);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeStreamRef = useRef<ActiveSharedStream | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const total = snapshot.questions.length;
  const question = snapshot.questions[Math.min(index, Math.max(total - 1, 0))];
  const questionId = question?.id;
  const viewerId = user?.id ?? null;
  const originalConversation = useMemo(
    () => (questionId ? snapshot.aiChats[questionId] ?? [] : []),
    [questionId, snapshot.aiChats],
  );

  useEffect(() => {
    setIndex(0);
  }, [snapshot]);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setInput("");
    setChatError(null);
    setContinuation([]);
    // Only fetch the private thread when the AI panel is actually open —
    // navigating questions with the panel closed must not fire one query
    // per question (N+1 on 40-question reviews).
    if (!showAI || !activityId || !viewerId || !questionId) {
      setLoadingContinuation(false);
      return;
    }
    let cancelled = false;
    setLoadingContinuation(true);
    void loadSharedActivityChat(activityId, viewerId, questionId)
      .then((messages) => {
        if (!cancelled) setContinuation(messages);
      })
      .catch((error) => {
        console.warn("[SharedActivityViewer] Could not load private continuation:", error);
        if (!cancelled) {
          setContinuation([]);
          setChatError("Could not load your private thread. Check your connection and try again.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingContinuation(false);
      });
    return () => {
      cancelled = true;
      // Closing the sheet, expanding/collapsing or switching questions must
      // not discard an in-flight reply. Save the partial answer for its own
      // thread before aborting the request.
      const active = activeStreamRef.current;
      activeStreamRef.current = null;
      abortRef.current = null;
      if (active) {
        active.controller.abort();
        persistSharedReply(active, active.assistantText, false);
      }
    };
  }, [activityId, questionId, revision, viewerId, showAI]);

  useEffect(() => {
    if (!showAI) return;
    const el = endRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [continuation, showAI, sending]);

  const goPrevious = useCallback(() => {
    setIndex((current) => Math.max(0, current - 1));
  }, []);
  const goNext = useCallback(() => {
    setIndex((current) => Math.min(total - 1, current + 1));
  }, [total]);

  const handleSignIn = useCallback(() => {
    navigate("/auth", {
      state: {
        from: {
          pathname: location.pathname,
          search: location.search,
          hash: location.hash,
        },
      },
    });
  }, [location, navigate]);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || sending || loadingContinuation || !question || !activityId || !viewerId) return;
    setChatError(null);
    setInput("");
    setSending(true);

    const questionId = question.id;
    const userMessage: SharedChatMessage = { role: "user", content: text };
    const history: AIChatMessage[] = [
      ...originalConversation.map((message) => ({ role: message.role, content: message.content })),
      ...continuation.map((message) => ({ role: message.role, content: message.content })),
      userMessage,
    ];

    setContinuation((previous) => [
      ...previous,
      userMessage,
      { role: "assistant", content: "" },
    ]);

    void saveSharedActivityChatMessage({
      activityId,
      viewerId,
      questionId,
      role: "user",
      content: text,
    }).catch((error) => {
      console.warn("[SharedActivityViewer] Could not save private question:", error);
      toast.error("Your message was answered but could not be saved to this device's thread.");
    });

    const controller = new AbortController();
    const stream: ActiveSharedStream = {
      controller,
      activityId,
      viewerId,
      questionId,
      assistantText: "",
    };
    abortRef.current = controller;
    activeStreamRef.current = stream;
    const systemPrompt = buildQuestionSystemPrompt(snapshot, question);
    const retrievalQuery = [
      question.subject,
      question.year,
      question.topic || "",
      question.prompt,
      question.options?.map((option) => option.text).join(" ") || "",
      text,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await streamChat(
        systemPrompt,
        history,
        {
          onDelta: (delta) => {
            // Ignore chunks from an aborted stream after switching question/view.
            if (activeStreamRef.current !== stream) return;
            stream.assistantText += delta;
            setContinuation((previous) => {
              const next = [...previous];
              if (next.length > 0 && next[next.length - 1]?.role === "assistant") {
                next[next.length - 1] = { role: "assistant", content: stream.assistantText };
              } else {
                next.push({ role: "assistant", content: stream.assistantText });
              }
              return next;
            });
          },
          onDone: () => {
            if (activeStreamRef.current !== stream || abortRef.current !== controller) return;
            abortRef.current = null;
            activeStreamRef.current = null;
            setSending(false);
            const finalText = stream.assistantText.trim();
            if (!finalText) {
              setContinuation((previous) => {
                const next = [...previous];
                if (next.length > 0 && next[next.length - 1]?.role === "assistant" && !next[next.length - 1].content) {
                  next.pop();
                }
                return next;
              });
              return;
            }
            setContinuation((previous) => {
              if (previous.length === 0 || previous[previous.length - 1]?.role !== "assistant") {
                return previous;
              }
              const next = [...previous];
              next[next.length - 1] = { role: "assistant", content: finalText };
              return next;
            });
            persistSharedReply(stream, finalText, true);
          },
          onError: (message) => {
            if (activeStreamRef.current !== stream || abortRef.current !== controller) return;
            abortRef.current = null;
            activeStreamRef.current = null;
            setSending(false);
            setChatError(message);
            toast.error(message);
            setContinuation((previous) => {
              const next = [...previous];
              if (next.length > 0 && next[next.length - 1]?.role === "assistant" && !next[next.length - 1].content) {
                next.pop();
              }
              return next;
            });
          },
        },
        "",
        question.subject,
        controller.signal,
        retrievalQuery,
        snapshot.examProgramId,
        undefined,
        "shared_activity",
      );
    } catch (error) {
      if (activeStreamRef.current !== stream || abortRef.current !== controller) return;
      abortRef.current = null;
      activeStreamRef.current = null;
      setSending(false);
      const message = error instanceof Error
        ? error.message
        : "The AI tutor could not answer. Please try again.";
      setChatError(message);
      toast.error(message);
      setContinuation((previous) => {
        const next = [...previous];
        if (next.length > 0 && next[next.length - 1]?.role === "assistant" && !next[next.length - 1].content) {
          next.pop();
        }
        return next;
      });
    }
  }, [
    activityId,
    continuation,
    input,
    loadingContinuation,
    originalConversation,
    question,
    sending,
    snapshot,
    viewerId,
  ]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  if (!question) {
    return (
      <div className={cn("rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground", className)}>
        This shared activity has no questions.
      </div>
    );
  }

  const hasOptions = Boolean(question.options && question.options.length > 0);
  const hasResult =
    question.isCorrect !== null &&
    question.isCorrect !== undefined &&
    question.isGradable !== false;
  const optionFeedback = hasResult
    ? {
        gradable: true,
        isCorrect: question.isCorrect === true,
        correctOption: question.correctAnswer ?? undefined,
      }
    : undefined;
  const showExplanation = Boolean(question.explanation) && Boolean(question.selectedAnswer || hasResult);
  const padding = compact ? "p-3" : "p-4 sm:p-5";

  return (
    <div className={cn("overflow-hidden rounded-2xl border border-border/70 bg-card text-left shadow-sm", className)}>
      <div className={cn("flex items-start gap-2.5 border-b border-border/60 bg-gradient-to-r from-primary/8 via-card to-accent/5", compact ? "p-3" : "p-4")}>
        <UserAvatar
          url={snapshot.owner.avatarUrl}
          name={snapshot.owner.displayName}
          className={compact ? "h-8 w-8 shrink-0" : "h-10 w-10 shrink-0"}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-semibold">{snapshot.owner.displayName || "Rutex learner"}</span>
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-primary">
              Shared activity
            </span>
          </div>
          <p className={cn("mt-0.5 truncate font-bold", compact ? "text-xs" : "text-sm")}>{snapshot.title}</p>
          <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
            {snapshot.subjectLabel}
            {snapshot.year ? ` · ${snapshot.year}` : " · All years"} · {snapshot.stats.answered}/{snapshot.stats.total} answered · {snapshot.stats.correct} correct
          </p>
        </div>
        {onExpand && (
          <button
            type="button"
            onClick={onExpand}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:scale-95"
            aria-label="Enlarge shared activity"
            title="Enlarge"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between border-b border-border/50 bg-secondary/25 px-3 py-1.5">
        <button
          type="button"
          onClick={goPrevious}
          disabled={index === 0}
          className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35"
          aria-label="Previous question"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Previous
        </button>
        <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
          {index + 1} / {total}
        </span>
        <button
          type="button"
          onClick={goNext}
          disabled={index >= total - 1}
          className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35"
          aria-label="Next question"
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className={padding}>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">
            Q{question.number}
          </span>
          {question.topic && <span>{question.topic}</span>}
        </div>

        <QuestionPrompt
          question={{
            id: question.id,
            question: question.prompt,
            imageUrl: question.imageUrl,
            imageUrls: question.imageUrls,
            imagePosition: question.imagePosition,
          }}
          alt="Shared past-question illustration"
          textClassName={compact ? "text-sm font-medium leading-relaxed" : "text-base font-medium leading-relaxed"}
        />

        {hasOptions && (
          <div className="mt-3">
            <QuestionOptions
              options={question.options}
              selectedOption={question.selectedAnswer ?? undefined}
              feedback={optionFeedback}
              disabled
              onSelect={() => {}}
            />
          </div>
        )}

        {!hasOptions && question.selectedAnswer && (
          <div className="mt-3 rounded-xl border border-border/70 bg-secondary/30 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {question.theoryAnswer ? "Your answer" : "Selected answer"}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">
              <QuestionMath content={question.selectedAnswer} />
            </p>
          </div>
        )}

        <div className="mt-3 rounded-xl border border-border/70 bg-muted/40 p-3 text-xs leading-relaxed" aria-live="polite">
          {!question.selectedAnswer ? (
            <span className="text-muted-foreground">Not answered in this shared session.</span>
          ) : hasOptions && hasResult ? (
            question.isCorrect ? (
              <div className="text-emerald-700 dark:text-emerald-400">
                <strong className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Correct!
                </strong>
              </div>
            ) : (
              <div className="text-red-700 dark:text-red-400">
                <strong className="inline-flex items-center gap-1">
                  <XCircle className="h-3.5 w-3.5" />
                  Not quite. Correct option: {question.correctAnswer}
                </strong>
              </div>
            )
          ) : hasOptions ? (
            <span className="text-muted-foreground">
              Selected option {question.selectedAnswer}. The answer key was not checked in this shared session.
            </span>
          ) : (
            <span className="text-muted-foreground">Answer submitted in this shared session.</span>
          )}

          {showExplanation && question.explanation && (
            <div className="mt-2 border-t border-border/50 pt-2 text-foreground">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Explanation</p>
              <QuestionMath content={question.explanation} />
              <ExplanationImages urls={question.explanationImages} />
            </div>
          )}

          {question.answerGuide && (question.selectedAnswer || question.category !== "objective") && (
            <div className="mt-2 border-t border-border/50 pt-2 text-foreground">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Answer guide</p>
              <p className="whitespace-pre-wrap leading-relaxed">
                <QuestionMath content={question.answerGuide} />
              </p>
            </div>
          )}
        </div>

        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowAI((open) => !open)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary/5 px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
            aria-expanded={showAI}
          >
            <Bot className="h-3.5 w-3.5" />
            {showAI ? "Close AI explanation" : "Need a deeper explanation?"}
            <Sparkles className="h-3 w-3 text-accent" />
          </button>

          {showAI && (
            <div className="mt-2 overflow-hidden rounded-2xl border border-primary/15 bg-gradient-to-b from-primary/5 to-background">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 px-3 py-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  <Bot className="h-3.5 w-3.5 text-primary" />
                  AI explanation
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-secondary/70 px-2 py-0.5 text-[9px] font-medium text-muted-foreground">
                  <Lock className="h-2.5 w-2.5" />
                  Private to each viewer
                </span>
              </div>

              <div className="max-h-64 space-y-2.5 overflow-y-auto p-3">
                {originalConversation.length > 0 && (
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Sharer&rsquo;s original AI conversation
                  </p>
                )}
                {originalConversation.map((message, messageIndex) => (
                  <ChatBubble key={`original-${messageIndex}`} role={message.role} content={message.content} />
                ))}

                {continuation.length > 0 && (
                  <p className="pt-1 text-[10px] font-semibold uppercase tracking-wide text-primary">
                    Your continuation · only you can see this
                  </p>
                )}
                {loadingContinuation ? (
                  <p className="py-3 text-center text-[11px] text-muted-foreground">Loading your private thread…</p>
                ) : (
                  continuation.map((message, messageIndex) => (
                    <ChatBubble
                      key={`continuation-${messageIndex}`}
                      role={message.role}
                      content={message.content}
                      streaming={sending && messageIndex === continuation.length - 1 && message.role === "assistant"}
                    />
                  ))
                )}
                {originalConversation.length === 0 && continuation.length === 0 && !loadingContinuation && (
                  <p className="py-2 text-center text-[11px] leading-relaxed text-muted-foreground">
                    Ask the AI tutor anything about this question. Your new chat stays private to you and never changes the sharer&rsquo;s thread.
                  </p>
                )}
                <div ref={endRef} />
              </div>

              {chatError && (
                <div role="alert" className="mx-3 mb-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11px] text-destructive">
                  {chatError}
                </div>
              )}

              {!user ? (
                <div className="border-t border-border/50 p-3">
                  <button
                    type="button"
                    onClick={handleSignIn}
                    className="w-full rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    Sign in to continue with AI
                  </button>
                  <p className="mt-1.5 text-center text-[10px] text-muted-foreground">
                    Original AI chats are visible above. Sign in to ask your own follow-up questions.
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleSend();
                  }}
                  className="border-t border-border/50 p-2.5"
                >
                  <div className="flex items-end gap-2">
                    <Textarea
                      value={input}
                      onChange={(event) => setInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          void handleSend();
                        }
                      }}
                      placeholder="Ask a follow-up about this question…"
                      rows={compact ? 1 : 2}
                      disabled={sending || loadingContinuation}
                      className="min-h-[38px] flex-1 resize-none rounded-xl border-border/60 bg-background/80 text-xs"
                    />
                    {sending ? (
                      <button
                        type="button"
                        onClick={handleStop}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive transition-colors hover:bg-destructive/20"
                        aria-label="Stop AI response"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!input.trim() || loadingContinuation}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
                        aria-label="Send private AI message"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1 flex items-center justify-center gap-1 text-[9px] text-muted-foreground">
                    <Lock className="h-2.5 w-2.5" />
                    This continuation is separate from the sharer and every other viewer
                  </p>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
