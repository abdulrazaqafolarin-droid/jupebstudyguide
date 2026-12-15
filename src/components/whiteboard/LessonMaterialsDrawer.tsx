import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  BookOpen,
  FilePlus2,
  FileText,
  Loader2,
  ListTree,
  MessageCircle,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { describeSource } from "@/lib/lesson-materials";
import type { MaterialProgress } from "@/lib/lesson-materials";
import type { SourceMaterial } from "@/lib/whiteboard-tutor";

export interface LessonTopic {
  index: number;
  label: string;
  body: string;
}

interface LessonMaterialsDrawerProps {
  open: boolean;
  onClose: () => void;
  topics: LessonTopic[];
  activeTopicIndex: number;
  onJumpToTopic: (index: number) => void;
  sources: SourceMaterial[];
  onAddMaterial: (file: File) => void;
  onRemoveSource: (id: string) => void;
  onAskAboutFile: (source: SourceMaterial) => void;
  busy: boolean;
  progress: MaterialProgress | null;
  error: string | null;
}

export function LessonMaterialsDrawer({
  open,
  onClose,
  topics,
  activeTopicIndex,
  onJumpToTopic,
  sources,
  onAddMaterial,
  onRemoveSource,
  onAskAboutFile,
  busy,
  progress,
  error,
}: LessonMaterialsDrawerProps) {
  const reduceMotion = useReducedMotion();
  const [tab, setTab] = useState<"topics" | "sources">("topics");
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose, open]);

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onAddMaterial(file);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[60]"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
        >
          <button
            type="button"
            className="absolute inset-0 bg-foreground/35 backdrop-blur-[2px]"
            onClick={onClose}
            aria-label="Close lesson materials"
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="lesson-materials-title"
            initial={reduceMotion ? false : { transform: "translateX(-100%)" }}
            animate={{ transform: "translateX(0px)" }}
            exit={reduceMotion ? { opacity: 0 } : { transform: "translateX(-100%)" }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
            className="absolute inset-y-0 left-0 flex w-[min(88vw,22rem)] flex-col border-r border-border/60 bg-background/95 shadow-2xl backdrop-blur-xl"
          >
            <header className="flex items-start gap-3 border-b border-border/60 px-4 pb-3 pt-[max(0.9rem,env(safe-area-inset-top))]">
              <span className="mt-0.5 grid h-8 w-8 place-items-center rounded-xl bg-primary/10 text-primary">
                <BookOpen className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="lesson-materials-title" className="text-sm font-semibold leading-tight">
                  Lesson materials
                </h2>
                <p className="mt-0.5 text-[10.5px] leading-snug text-muted-foreground">
                  Jump through the plan or add your own notes.
                </p>
              </div>
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                aria-label="Close lesson materials"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="grid grid-cols-2 gap-1 px-3 pt-3" role="tablist" aria-label="Lesson material sections">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "topics"}
                onClick={() => setTab("topics")}
                className={cn(
                  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full text-[11px] font-semibold transition-colors",
                  tab === "topics" ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-secondary/60",
                )}
              >
                <ListTree className="h-3.5 w-3.5" aria-hidden="true" />
                Topics
                <span className="rounded-full bg-background/70 px-1.5 text-[9px] tabular-nums">{topics.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "sources"}
                onClick={() => setTab("sources")}
                className={cn(
                  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full text-[11px] font-semibold transition-colors",
                  tab === "sources" ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-secondary/60",
                )}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Sources
                <span className="rounded-full bg-background/70 px-1.5 text-[9px] tabular-nums">{sources.length}</span>
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
              {tab === "topics" ? (
                topics.length ? (
                  <ol className="space-y-1.5">
                    {topics.map((topic) => (
                      <li key={`${topic.index}-${topic.label}`}>
                        <button
                          type="button"
                          onClick={() => onJumpToTopic(topic.index)}
                          className={cn(
                            "flex w-full items-start gap-2.5 rounded-xl border px-2.5 py-2.5 text-left transition-colors",
                            activeTopicIndex === topic.index
                              ? "border-primary/35 bg-primary/[0.07]"
                              : "border-transparent hover:border-border/60 hover:bg-secondary/45",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[9px] font-bold",
                              activeTopicIndex === topic.index
                                ? "bg-primary text-primary-foreground"
                                : "bg-secondary text-muted-foreground",
                            )}
                          >
                            {topic.index + 1}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[12px] font-semibold leading-snug">{topic.label}</span>
                            {topic.body && (
                              <span className="mt-0.5 line-clamp-2 block text-[10.5px] leading-snug text-muted-foreground">
                                {topic.body}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="rounded-xl border border-dashed border-border/70 px-3 py-6 text-center">
                    <ListTree className="mx-auto h-5 w-5 text-muted-foreground/70" aria-hidden="true" />
                    <p className="mt-2 text-xs font-medium">No topics yet</p>
                    <p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">
                      The tutor's plan becomes the topic list as soon as the lesson starts.
                    </p>
                  </div>
                )
              ) : sources.length ? (
                <ul className="space-y-2">
                  {sources.map((source) => (
                    <li key={source.id} className="rounded-xl border border-border/60 bg-card/70 px-2.5 py-2.5">
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground">
                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11.5px] font-semibold" title={source.name}>
                            {source.name}
                          </p>
                          <p className="mt-0.5 text-[9.5px] text-muted-foreground">{describeSource(source)}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveSource(source.id)}
                          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`Remove ${source.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="mt-1.5 line-clamp-3 text-[10.5px] leading-relaxed text-muted-foreground">
                        {source.excerpt}
                      </p>
                      <button
                        type="button"
                        onClick={() => onAskAboutFile(source)}
                        disabled={busy}
                        className="mt-2 inline-flex min-h-8 items-center gap-1.5 rounded-full border border-primary/25 bg-primary/[0.06] px-2.5 text-[10.5px] font-semibold text-primary transition-colors hover:bg-primary/[0.1] disabled:opacity-45"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Ask your tutor about this file
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="rounded-xl border border-dashed border-border/70 px-3 py-6 text-center">
                  <FileText className="mx-auto h-5 w-5 text-muted-foreground/70" aria-hidden="true" />
                  <p className="mt-2 text-xs font-medium">No sources attached</p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">
                    Add a PDF, DOCX, text file or a photo. The tutor uses the pages that match your question.
                  </p>
                </div>
              )}

              {error && (
                <p className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[10.5px] leading-relaxed text-destructive" role="alert">
                  {error}
                </p>
              )}

              {progress && (
                <div className="mt-3 rounded-xl border border-primary/25 bg-primary/[0.06] px-2.5 py-2" role="status">
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
                    <p className="min-w-0 flex-1 truncate text-[10.5px] font-medium text-foreground/85">
                      {progress.stage}
                    </p>
                    <span className="text-[9px] font-semibold tabular-nums text-muted-foreground">
                      {Math.round(progress.pct)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-300"
                      style={{ width: `${Math.max(2, progress.pct)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <footer className="border-t border-border/60 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx,.txt,.md,.markdown,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/*"
                className="hidden"
                onChange={pick}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground transition-transform active:scale-[0.99] disabled:opacity-45"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <FilePlus2 className="h-4 w-4" aria-hidden="true" />
                )}
                {busy ? "Reading your file…" : "Add PDF, DOCX or photo"}
              </button>
            </footer>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
