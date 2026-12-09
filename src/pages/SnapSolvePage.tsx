import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { motion, useReducedMotion, type Transition, type Variants } from "framer-motion";
import {
  ArrowLeft,
  Camera,
  Check,
  Copy,
  ImagePlus,
  Loader2,
  RotateCcw,
  ScanLine,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Mascot } from "@/components/companion/Mascot";
import { MathRenderer } from "@/components/MathRenderer";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import { useAttachment } from "@/hooks/useAttachment";
import { useImageCompression } from "@/hooks/useImageCompression";
import { useUserStorage } from "@/hooks/useUserStorage";
import { streamChat, type AIChatMessage } from "@/lib/ai-service";
import {
  SNAP_FOLLOW_UPS,
  SNAP_SUBJECTS,
  addSnapHistoryRecord,
  buildSnapSolveSystemPrompt,
  buildSnapSolveUserMessage,
  createSnapRecord,
  formatSnapTimestamp,
  getSnapSubjectLabel,
  parseSnapHistory,
  updateSnapHistoryRecord,
  type SnapSolveRecord,
  type SnapSubjectId,
} from "@/lib/snap-solve";
import { cn } from "@/lib/utils";

/* Same spring the home quick actions use — one motion voice across the app. */
const fastSpring: Transition = { type: "spring", stiffness: 400, damping: 15, mass: 0.6 };
const historyContainer: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.04 } },
};
const historyItem: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } },
};

/**
 * Snap & Solve — photograph a question and get a structured, step-by-step
 * explanation from Kito. The image travels through the same authenticated
 * vision path as the tutor; no provider or model details are shown.
 *
 * History stores the text answer only (never the photo) so a student can
 * revisit the method without paying a second request or filling local storage
 * with camera images.
 */
export default function SnapSolvePage() {
  const navigate = useNavigate();
  const { programId, isJambWorkspace } = useExamProgram();
  const backTo = isJambWorkspace ? "/jamb" : "/";
  const reduceMotion = useReducedMotion();
  const { compressImage } = useImageCompression();
  const { attachment, isProcessing, addAttachment, clearAttachment } = useAttachment();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const libraryInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<AIChatMessage[]>([]);

  const [subject, setSubject] = useState<SnapSubjectId>("general");
  const [note, setNote] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [recordId, setRecordId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [followUp, setFollowUp] = useState("");

  const [history, setHistory] = useUserStorage<SnapSolveRecord[]>(
    `snap-solve-history:${programId}`,
    [],
    { parse: (raw) => parseSnapHistory(JSON.parse(raw)) },
  );

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        toast.error("Choose a photo of the question (JPG, PNG or WebP).");
        return;
      }
      setError(null);
      setCopied(false);
      let candidate = file;
      if (file.size > 1_500_000) {
        try {
          const blob = await compressImage(file, 1600, 0.82);
          const name = file.name.replace(/\.[^.]+$/, "") || "question";
          candidate = new File([blob], `${name}.jpg`, {
            type: blob.type || "image/jpeg",
            lastModified: Date.now(),
          });
        } catch {
          // Fall back to the original; the attachment hook still enforces 10 MB.
        }
      }
      await addAttachment(candidate);
    },
    [addAttachment, compressImage],
  );

  const onFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      void handleFile(file);
    },
    [handleFile],
  );

  const saveRecord = useCallback(
    (fullAnswer: string) => {
      if (!fullAnswer.trim()) return;
      const record = createSnapRecord({
        programme: programId,
        subject,
        answer: fullAnswer,
      });
      setRecordId(record.id);
      setHistory((current) => addSnapHistoryRecord(current, record));
    },
    [programId, setHistory, subject],
  );

  const solve = useCallback(async () => {
    if (!attachment || isProcessing || isStreaming) return;

    setError(null);
    setAnswer("");
    setRecordId(null);
    setCopied(false);
    setIsStreaming(true);

    const userMessage = buildSnapSolveUserMessage({ programme: programId, subject, note });
    const requestMessages: AIChatMessage[] = [
      {
        role: "user",
        content: userMessage,
        attachment: {
          base64: attachment.base64,
          mimeType: attachment.mimeType,
          name: attachment.name,
        },
      },
    ];
    messagesRef.current = requestMessages;

    const controller = new AbortController();
    abortRef.current = controller;
    let full = "";
    let failed = false;

    await streamChat(
      buildSnapSolveSystemPrompt(programId),
      requestMessages,
      {
        onDelta: (text) => {
          full += text;
          setAnswer((current) => current + text);
        },
        onDone: () => {
          setIsStreaming(false);
          abortRef.current = null;
          if (controller.signal.aborted) return;
          if (!full.trim()) {
            setError("The tutor didn't return an answer. Try a clearer photo.");
            return;
          }
          messagesRef.current = [...requestMessages, { role: "assistant", content: full }];
          saveRecord(full);
        },
        onError: (message) => {
          failed = true;
          setIsStreaming(false);
          abortRef.current = null;
          setError(message);
        },
      },
      undefined,
      subject === "general" ? undefined : subject,
      controller.signal,
      userMessage,
      programId,
    );

    if (failed && !full.trim()) setAnswer("");
  }, [attachment, isProcessing, isStreaming, note, programId, saveRecord, subject]);

  const askFollowUp = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed || !answer.trim() || isStreaming) return;

      const previousAnswer = answer;
      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);
      setError(null);
      setCopied(false);
      setFollowUp("");

      const userMessage: AIChatMessage = {
        role: "user",
        content: trimmed,
        attachment: attachment
          ? {
              base64: attachment.base64,
              mimeType: attachment.mimeType,
              name: attachment.name,
            }
          : undefined,
      };
      const requestMessages = [...messagesRef.current, userMessage];
      messagesRef.current = requestMessages;
      setAnswer(`${previousAnswer}\n\n---\n\n**Follow-up:** ${trimmed}\n\n`);

      let full = "";
      await streamChat(
        buildSnapSolveSystemPrompt(programId),
        requestMessages,
        {
          onDelta: (text) => {
            full += text;
            setAnswer((current) => current + text);
          },
          onDone: () => {
            setIsStreaming(false);
            abortRef.current = null;
            if (controller.signal.aborted) return;
            if (!full.trim()) {
              setAnswer(previousAnswer);
              setError("The tutor didn't return an answer. Please try again.");
              return;
            }
            messagesRef.current = [...requestMessages, { role: "assistant", content: full }];
            if (recordId) {
              const combined = `${previousAnswer}\n\n---\n\n**Follow-up:** ${trimmed}\n\n${full}`;
              setHistory((current) => updateSnapHistoryRecord(current, recordId, combined));
            }
          },
          onError: (message) => {
            setIsStreaming(false);
            abortRef.current = null;
            if (!full.trim()) setAnswer(previousAnswer);
            setError(message);
          },
        },
        undefined,
        subject === "general" ? undefined : subject,
        controller.signal,
        trimmed,
        programId,
      );
    },
    [answer, attachment, isStreaming, programId, recordId, setHistory, subject],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  }, []);

  const startFresh = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    clearAttachment();
    setAnswer("");
    setError(null);
    setNote("");
    setSubject("general");
    setRecordId(null);
    setCopied(false);
    setFollowUp("");
    messagesRef.current = [];
  }, [clearAttachment]);

  const loadRecord = useCallback(
    (record: SnapSolveRecord) => {
      abortRef.current?.abort();
      abortRef.current = null;
      setIsStreaming(false);
      clearAttachment();
      setAnswer(record.answer);
      setSubject(record.subject);
      setNote("");
      setError(null);
      setRecordId(record.id);
      setCopied(false);
      setFollowUp("");
      messagesRef.current = [
        {
          role: "user",
          content: `Here is the solution you gave me earlier. Use it as context for my follow-up.\n\n${record.answer}`,
        },
        {
          role: "assistant",
          content: "I have the earlier solution in context. Ask your follow-up.",
        },
      ];
      window.scrollTo({ top: 0, behavior: "auto" });
    },
    [clearAttachment],
  );

  const deleteRecord = useCallback(
    (id: string) => {
      setHistory((current) => current.filter((record) => record.id !== id));
      if (recordId === id) setRecordId(null);
    },
    [recordId, setHistory],
  );

  const copyAnswer = useCallback(async () => {
    if (!answer.trim()) return;
    try {
      await navigator.clipboard.writeText(answer);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      toast.success("Solution copied.");
    } catch {
      toast.error("Couldn't copy the solution on this device.");
    }
  }, [answer]);

  const submitFollowUp = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      void askFollowUp(followUp);
    },
    [askFollowUp, followUp],
  );

  const hasAnswer = answer.trim().length > 0;

  return (
    <div className="syllabus-glass-page min-h-screen">
      <header className="glass-bar sticky top-0 z-10">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => navigate(backTo)}
            aria-label="Go back"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="glass-chip flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-primary">
              <ScanLine className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="heading text-sm font-semibold">Snap &amp; Solve</h1>
              <p className="text-[11px] text-muted-foreground">Photo → method → final answer</p>
            </div>
          </div>
          {(hasAnswer || attachment) && (
            <button
              type="button"
              onClick={startFresh}
              className="glass-chip rounded-full px-3 py-1.5 text-[11px] font-semibold text-muted-foreground transition-colors duration-150 ease-out hover:border-primary/40 hover:text-primary"
            >
              New question
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl px-4 pb-12 pt-5">
        <section className="glass-card rounded-2xl p-4">
          <div className="flex items-start gap-3">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div>
              <h2 className="text-sm font-semibold">One question at a time</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Fill the frame with the question, keep the page flat and avoid shadows. Kito will
                read it, show the method, and check the final answer with you.
              </p>
            </div>
          </div>
        </section>

        <section className="glass-card chalk-texture mt-4 rounded-2xl p-4" aria-label="Question photo">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Your question</h2>
            <span className="text-[10px] text-muted-foreground">JPG, PNG or WebP · up to 10 MB</span>
          </div>

          {attachment?.preview ? (
            <div className="mt-3 overflow-hidden rounded-xl border border-white/50 bg-background/40 dark:border-white/10 dark:bg-black/20">
              <img
                src={attachment.preview}
                alt="Question photo preview"
                className="mx-auto max-h-72 w-full object-contain"
              />
              <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-2">
                <p className="min-w-0 truncate text-[11px] text-muted-foreground">{attachment.name}</p>
                <button
                  type="button"
                  onClick={clearAttachment}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                >
                  <X className="h-3.5 w-3.5" /> Remove
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <motion.button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                disabled={isProcessing}
                whileHover={reduceMotion ? undefined : { scale: 1.02, y: -2, transition: fastSpring }}
                whileTap={reduceMotion ? undefined : { scale: 0.97, transition: fastSpring }}
                className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-primary/45 bg-primary/[0.05] px-3 text-center transition-colors duration-150 ease-out hover:border-primary/70 hover:bg-primary/[0.1] disabled:opacity-60"
              >
                <Camera className="h-6 w-6 text-primary" />
                <span className="text-xs font-semibold">Take photo</span>
                <span className="text-[10px] text-muted-foreground">Use the camera</span>
              </motion.button>
              <motion.button
                type="button"
                onClick={() => libraryInputRef.current?.click()}
                disabled={isProcessing}
                whileHover={reduceMotion ? undefined : { scale: 1.02, y: -2, transition: fastSpring }}
                whileTap={reduceMotion ? undefined : { scale: 0.97, transition: fastSpring }}
                className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/50 bg-white/25 px-3 text-center transition-colors duration-150 ease-out hover:border-primary/40 hover:bg-primary/[0.07] disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.04]"
              >
                <ImagePlus className="h-6 w-6 text-muted-foreground" />
                <span className="text-xs font-semibold">Choose photo</span>
                <span className="text-[10px] text-muted-foreground">From your gallery</span>
              </motion.button>
            </div>
          )}

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            aria-label="Take a photo of the question"
            onChange={onFileChange}
          />
          <input
            ref={libraryInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label="Choose a photo of the question"
            onChange={onFileChange}
          />

          {isProcessing && (
            <p className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Preparing your photo…
            </p>
          )}

          {attachment && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="glass-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out hover:border-primary/40 hover:text-primary active:scale-[0.97] motion-reduce:active:scale-100"
              >
                <Camera className="h-3.5 w-3.5" /> Retake
              </button>
              <button
                type="button"
                onClick={() => libraryInputRef.current?.click()}
                className="glass-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out hover:border-primary/40 hover:text-primary active:scale-[0.97] motion-reduce:active:scale-100"
              >
                <ImagePlus className="h-3.5 w-3.5" /> Choose another
              </button>
            </div>
          )}

          <div className="mt-4">
            <p className="text-[11px] font-medium text-muted-foreground">Subject (optional)</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Question subject">
              {SNAP_SUBJECTS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setSubject(option.id)}
                  aria-pressed={subject === option.id}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:active:scale-100",
                    subject === option.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "glass-chip text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <label htmlFor="snap-note" className="mt-4 block text-[11px] font-medium text-muted-foreground">
            What are you stuck on? (optional)
          </label>
          <textarea
            id="snap-note"
            value={note}
            onChange={(event) => setNote(event.target.value.slice(0, 300))}
            placeholder="e.g. I understand step 1 but not why we divide by 2"
            rows={2}
            className="mt-1.5 w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
          />

          {error && (
            <div role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          <div className="mt-4 flex items-center gap-2">
            {isStreaming ? (
              <button
                type="button"
                onClick={stop}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold transition-colors hover:bg-secondary"
              >
                <Square className="h-4 w-4" /> Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void solve()}
                disabled={!attachment || isProcessing}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Sparkles className="h-4 w-4" />
                {hasAnswer ? "Solve this photo" : "Solve my question"}
              </button>
            )}
            {attachment && !isStreaming && (
              <button
                type="button"
                onClick={clearAttachment}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border px-3 text-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                aria-label="Remove photo"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
          <p className="mt-2 text-center text-[10px] text-muted-foreground">
            Your photo is sent for analysis only when you tap Solve.
          </p>
        </section>

        {hasAnswer && (
          <section className="glass-card mt-4 overflow-hidden rounded-2xl" aria-label="Tutor solution">
            <div className="flex items-center justify-between gap-2 border-b border-white/40 px-4 py-2.5 dark:border-white/[0.08]">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                </span>
                <span className="text-xs font-semibold">Kito&apos;s solution</span>
                {recordId && (
                  <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                    Saved
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void copyAnswer()}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
            <div className="px-4 py-4" aria-busy={isStreaming}>
              <MathRenderer content={answer} className="text-sm leading-relaxed" />
              {isStreaming && (
                <div className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground" role="status">
                  <Mascot state="thinking" decorative size={36} />
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Working through it…
                </div>
              )}
            </div>

            {!isStreaming && (
              <div className="border-t border-white/40 px-4 py-3 dark:border-white/[0.08]">
                <p className="text-[11px] font-medium text-muted-foreground">Ask a follow-up</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {SNAP_FOLLOW_UPS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void askFollowUp(prompt)}
                      className="glass-chip rounded-full px-2.5 py-1 text-[11px] transition-colors duration-150 ease-out hover:border-primary/40 hover:text-primary"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
                <form onSubmit={submitFollowUp} className="mt-2 flex items-end gap-2">
                  <input
                    value={followUp}
                    onChange={(event) => setFollowUp(event.target.value.slice(0, 300))}
                    placeholder="Type a follow-up question…"
                    aria-label="Follow-up question"
                    className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
                  />
                  <button
                    type="submit"
                    disabled={!followUp.trim()}
                    aria-label="Send follow-up"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              </div>
            )}
          </section>
        )}

        <section className="mt-6" aria-labelledby="snap-history-heading">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="snap-history-heading" className="text-sm font-semibold">
              Recent solutions
            </h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => setHistory([])}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-destructive"
              >
                <RotateCcw className="h-3 w-3" /> Clear
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <div className="glass-chip rounded-xl px-4 py-5 text-center text-xs text-muted-foreground">
              Solved questions will appear here — text only, never the photo. You can reopen one and
              keep asking follow-ups.
            </div>
          ) : (
            <motion.ul
              className="space-y-1.5"
              variants={reduceMotion ? undefined : historyContainer}
              initial={reduceMotion ? false : "hidden"}
              animate="show"
            >
              {history.map((record) => (
                <motion.li
                  key={record.id}
                  variants={reduceMotion ? undefined : historyItem}
                  className="group flex items-stretch gap-1"
                >
                  <button
                    type="button"
                    onClick={() => loadRecord(record)}
                    className="glass-chip flex min-w-0 flex-1 flex-col gap-0.5 rounded-xl px-3 py-2 text-left transition-colors duration-150 ease-out hover:border-primary/40 hover:bg-primary/10"
                  >
                    <span className="flex items-center gap-2 text-[10px] text-muted-foreground">
                      <span className="rounded bg-secondary px-1.5 py-0.5 font-medium">
                        {getSnapSubjectLabel(record.subject)}
                      </span>
                      {formatSnapTimestamp(record.createdAt)}
                    </span>
                    <span className="truncate text-xs text-foreground">{record.preview || "Saved solution"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteRecord(record.id)}
                    aria-label="Delete saved solution"
                    className="inline-flex w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground opacity-60 transition-colors hover:bg-destructive/10 hover:text-destructive md:opacity-0 md:group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </motion.li>
              ))}
            </motion.ul>
          )}
        </section>

        <p className="glass-chip mt-5 rounded-xl p-3 text-[11px] leading-relaxed text-muted-foreground">
          Kito teaches the method, but a photo can miss a symbol. Check the question against your
          textbook before trusting a final answer — and write the steps out yourself.
        </p>
      </main>
    </div>
  );
}
