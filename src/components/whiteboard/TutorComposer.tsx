import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  ArrowUp,
  Camera,
  FilePlus2,
  FileText,
  ImagePlus,
  Loader2,
  Mic,
  Plus,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import type { Attachment } from "@/hooks/useAttachment";
import {
  useWhiteboardSpeech,
  type WhiteboardTranscriber,
} from "@/hooks/useWhiteboardSpeech";
import type { ExamProgramId } from "@/lib/exam-program";

interface TutorComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  attachment: Attachment | null;
  processing: boolean;
  onPickFile: (file: File) => void;
  onClearAttachment: () => void;
  starters?: readonly string[];
  showStarters?: boolean;
  onStarter?: (starter: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Increment to move focus into the composer after a board selection. */
  focusSignal?: number;
  processingLabel?: string;
  language?: string | null;
  examProgramId?: ExamProgramId;
  /** Test seam for the server transcription fallback. */
  transcribe?: WhiteboardTranscriber;
  /**
   * Call mode: finalized speech starts the next tutor turn directly instead of
   * being inserted into the composer. Omit to keep dictation behavior.
   */
  onVoiceSend?: (utterance: string) => void;
  /** Hold narration while a call-style voice turn is being captured. */
  onVoiceStart?: () => void;
  onVoiceEnd?: () => void;
}

/**
 * One glass capsule does all the input work: type, talk, or attach. Camera,
 * photo and file live behind a single plus button that springs out a tray;
 * the microphone toggles listening (mute/unmute) right in the bar.
 */
export function TutorComposer({
  value,
  onChange,
  onSend,
  attachment,
  processing,
  onPickFile,
  onClearAttachment,
  starters = [],
  showStarters = false,
  onStarter,
  disabled = false,
  placeholder = "Ask the tutor anything…",
  focusSignal = 0,
  processingLabel,
  language,
  examProgramId = "jupeb",
  transcribe,
  onVoiceSend,
  onVoiceStart,
  onVoiceEnd,
}: TutorComposerProps) {
  const reduceMotion = useReducedMotion();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const callMode = Boolean(onVoiceSend);
  const callHeldRef = useRef(false);
  const onVoiceStartRef = useRef(onVoiceStart);
  const onVoiceEndRef = useRef(onVoiceEnd);
  onVoiceStartRef.current = onVoiceStart;
  onVoiceEndRef.current = onVoiceEnd;
  const speech = useWhiteboardSpeech({
    value,
    onChange,
    language,
    examProgramId,
    disabled: disabled || processing,
    transcribe,
    onSubmit: onVoiceSend,
  });
  const listening = speech.listening;

  useEffect(() => {
    if (!callMode || !callHeldRef.current) return;
    if (speech.status === "idle") {
      callHeldRef.current = false;
      onVoiceEndRef.current?.();
    }
  }, [callMode, speech.error, speech.status]);

  useEffect(() => {
    if (callMode || !callHeldRef.current) return;
    callHeldRef.current = false;
    onVoiceEndRef.current?.();
  }, [callMode]);

  useEffect(
    () => () => {
      if (!callHeldRef.current) return;
      callHeldRef.current = false;
      onVoiceEndRef.current?.();
    },
    [],
  );

  const handleMic = () => {
    if (!callMode) {
      speech.toggle();
      return;
    }
    if (speech.status === "idle" && !disabled && !processing) {
      callHeldRef.current = true;
      onVoiceStartRef.current?.();
    }
    speech.toggle();
  };

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "0px";
    node.style.height = `${Math.min(node.scrollHeight, 104)}px`;
  }, [value]);

  useEffect(() => {
    if (!focusSignal) return;
    const node = textareaRef.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
  }, [focusSignal]);

  const canSend = !disabled && !processing && (value.trim().length > 0 || Boolean(attachment));

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    setAttachOpen(false);
    if (file) onPickFile(file);
  };

  const attachOptions = [
    {
      id: "camera",
      label: "Camera",
      hint: "Take a photo",
      icon: Camera,
      action: () => cameraRef.current?.click(),
    },
    {
      id: "photo",
      label: "Photo",
      hint: "From gallery",
      icon: ImagePlus,
      action: () => galleryRef.current?.click(),
    },
    {
      id: "file",
      label: "File",
      hint: "PDF or document",
      icon: FilePlus2,
      action: () => fileRef.current?.click(),
    },
  ];

  return (
    <div className="shrink-0 space-y-2" data-avatar-composer="">
      {showStarters && starters.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {starters.map((starter) => (
            <button
              key={starter}
              type="button"
              onClick={() => onStarter?.(starter)}
              className="shrink-0 rounded-full border border-border/60 bg-card/70 px-3 py-1.5 text-[11px] font-medium text-foreground/80 backdrop-blur transition-transform active:scale-95"
            >
              {starter}
            </button>
          ))}
        </div>
      )}

      {(() => {
        const voiceMessage = speech.error
          ? speech.error
          : callMode
            ? speech.listening
              ? "Listening… speak naturally, then pause or tap the mic to send."
              : null
            : speech.status === "transcribing"
              ? "Transcribing your voice…"
              : speech.notice
                ? speech.notice
                : speech.interim
                  ? `Listening: ${speech.interim}`
                  : speech.status === "listening"
                    ? "Listening… tap the microphone to stop."
                    : speech.status === "recording"
                      ? "Recording your voice — tap the microphone to finish."
                      : null;
        if (!voiceMessage) return null;
        return (
          <div
            role={speech.error ? "alert" : "status"}
            aria-live="polite"
            className={cn(
              "flex items-start gap-2 rounded-2xl border px-2.5 py-1.5 text-[11px] leading-snug",
              speech.error
                ? "border-destructive/35 bg-destructive/[0.07] text-destructive"
                : "border-primary/25 bg-primary/[0.05] text-foreground/85",
            )}
          >
            {callMode && speech.listening ? (
              <span className="relative mt-1 flex h-2 w-2 shrink-0" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive/50" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-destructive" />
              </span>
            ) : speech.transcribing ? (
              <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
            ) : (
              <Mic className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 break-words">{voiceMessage}</span>
            {(speech.error || speech.notice) && !speech.listening && !speech.transcribing && (
              <button
                type="button"
                onClick={speech.dismissFeedback}
                className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                aria-label="Dismiss voice message"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })()}

      <div
        className={cn(
          "glass-card relative rounded-[26px] border-border/60 p-1.5",
          callMode && listening && "ring-2 ring-destructive/15",
        )}
      >
        {attachment && (
          <div className="mb-1 flex items-center gap-2 rounded-2xl bg-secondary/60 px-2 py-1.5">
            {attachment.preview ? (
              <img
                src={attachment.preview}
                alt=""
                className="h-9 w-9 rounded-lg object-cover ring-1 ring-border/60"
              />
            ) : (
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-card ring-1 ring-border/60">
                <FileText className="h-4 w-4 text-muted-foreground" />
              </span>
            )}
            <span className="min-w-0 flex-1 truncate text-xs font-medium">{attachment.name}</span>
            <button
              type="button"
              onClick={onClearAttachment}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-background/60 hover:text-foreground"
              aria-label="Remove attachment"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <AnimatePresence>
          {attachOpen && (
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
              transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 32 }}
              className="absolute bottom-[calc(100%+0.5rem)] left-1.5 z-40 w-64 rounded-2xl border border-border/60 bg-card/95 p-1.5 shadow-[0_18px_38px_-22px_hsl(var(--foreground)/0.5)] backdrop-blur-xl"
              role="group"
              aria-label="Add a photo or file"
            >
              <p className="px-1.5 pb-1 pt-0.5 text-[8.5px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
                Add to your question
              </p>
              <div className="grid grid-cols-3 gap-1">
                {attachOptions.map((option) => {
                  const Icon = option.icon;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={option.action}
                      disabled={disabled || processing}
                      className="flex flex-col items-center gap-1 rounded-xl border border-border/50 bg-background/55 px-1.5 py-2.5 transition-colors hover:border-primary/35 hover:bg-primary/[0.06] disabled:opacity-40"
                    >
                      <span className="grid h-8 w-8 place-items-center rounded-full bg-secondary/80 text-muted-foreground transition-colors hover:text-primary">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="text-[10.5px] font-semibold leading-none">{option.label}</span>
                      <span className="text-[8.5px] leading-none text-muted-foreground">
                        {option.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex items-end gap-1">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canSend) onSend();
              }
            }}
            rows={1}
            placeholder={attachment ? "Tell the tutor what to do with this file…" : placeholder}
            className="max-h-[104px] min-h-[38px] flex-1 resize-none bg-transparent px-2.5 py-2 text-sm leading-snug text-foreground outline-none placeholder:text-muted-foreground"
            aria-label="Ask the whiteboard tutor"
          />

          <div className="flex shrink-0 items-center gap-0.5 pb-0.5">
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={pick}
            />
            <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={pick} />
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,.markdown,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              className="hidden"
              onChange={pick}
            />
            <button
              type="button"
              onClick={() => setAttachOpen((open) => !open)}
              disabled={disabled || processing}
              aria-label={attachOpen ? "Close the photo and file tray" : "Add a photo or file"}
              aria-expanded={attachOpen}
              title="Add photo or file"
              className={cn(
                "grid h-9 w-9 place-items-center rounded-full transition-colors disabled:opacity-40",
                attachOpen
                  ? "bg-primary/12 text-primary"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              <Plus
                className={cn(
                  "h-[19px] w-[19px] transition-transform",
                  attachOpen && "rotate-45",
                )}
                strokeWidth={2.2}
              />
            </button>
            {speech.supported && (
              <button
                type="button"
                onClick={handleMic}
                disabled={disabled || processing}
                className={cn(
                  "grid h-9 w-9 place-items-center rounded-full transition-colors disabled:opacity-40",
                  speech.transcribing
                    ? "bg-primary/12 text-primary"
                    : listening
                      ? "bg-destructive/12 text-destructive"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
                aria-label={
                  callMode
                    ? speech.transcribing
                      ? "Cancel voice message"
                      : listening
                        ? "Send voice message"
                        : "Ask with your voice"
                    : speech.transcribing
                      ? "Cancel voice transcription"
                      : listening
                        ? "Mute the microphone"
                        : "Unmute the microphone"
                }
                aria-pressed={listening}
                title={
                  callMode
                    ? speech.transcribing
                      ? "Sending your message… tap to cancel"
                      : listening
                        ? "Listening… tap to send"
                        : "Ask by voice"
                    : speech.transcribing
                      ? "Transcribing… tap to cancel"
                      : listening
                        ? "Listening… tap to stop"
                        : "Voice input"
                }
              >
                {speech.transcribing ? (
                  <Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden="true" />
                ) : listening ? (
                  <span className="relative grid place-items-center">
                    <span className="absolute h-6 w-6 animate-ping rounded-full bg-destructive/15" />
                    <Mic className="relative h-[18px] w-[18px]" />
                  </span>
                ) : (
                  <Mic className="h-[18px] w-[18px]" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => onSend()}
              disabled={!canSend}
              className={cn(
                "grid h-9 w-9 place-items-center rounded-full transition-all",
                canSend
                  ? "bg-primary text-primary-foreground shadow-sm active:scale-95"
                  : "bg-secondary text-muted-foreground",
              )}
              aria-label={processing ? processingLabel || "Tutor is working" : "Send to the tutor"}
            >
              {processing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" strokeWidth={2.6} />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
