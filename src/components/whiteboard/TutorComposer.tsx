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
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Attachment } from "@/hooks/useAttachment";

type SpeechResultEvent = {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
};

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function speechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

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
}

/**
 * One glass capsule does all the input work: type, attach a photo, or pick a
 * starter. The two photo buttons are separate because "take a photo of the
 * question" and "pick a screenshot" are genuinely different intents.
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
}: TutorComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [listening, setListening] = useState(false);
  const [micSupported, setMicSupported] = useState(false);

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

  useEffect(() => {
    setMicSupported(Boolean(speechRecognitionConstructor()));
    return () => {
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  const toggleMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Recognition = speechRecognitionConstructor();
    if (!Recognition) {
      setMicSupported(false);
      return;
    }
    const recognition = new Recognition();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = "en-NG";
    let finalText = "";
    recognition.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) finalText += `${result[0]?.transcript ?? ""} `;
      }
    };
    recognition.onerror = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      const clean = finalText.replace(/\s+/g, " ").trim();
      if (!clean) return;
      onChange(`${value}${value.trim() ? " " : ""}${clean}`);
    };
    recognitionRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      recognitionRef.current = null;
    }
  };

  const canSend = !disabled && !processing && (value.trim().length > 0 || Boolean(attachment));

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onPickFile(file);
    event.target.value = "";
  };

  return (
    <div className="shrink-0 space-y-2">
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

      <div className="glass-card rounded-[26px] border-border/60 p-1.5">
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
            {micSupported && (
              <button
                type="button"
                onClick={toggleMic}
                disabled={disabled || processing}
                className={cn(
                  "grid h-9 w-9 place-items-center rounded-full transition-colors disabled:opacity-40",
                  listening
                    ? "bg-destructive/12 text-destructive"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
                aria-label={listening ? "Stop and send voice input" : "Turn on microphone"}
                aria-pressed={listening}
                title={listening ? "Listening… tap to stop" : "Voice input"}
              >
                {listening ? (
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
              onClick={() => fileRef.current?.click()}
              disabled={disabled || processing}
              className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
              aria-label="Attach a PDF or document"
              title="Attach a file"
            >
              <FilePlus2 className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              disabled={disabled || processing}
              className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
              aria-label="Take a photo of the question"
              title="Take a photo"
            >
              <Camera className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => galleryRef.current?.click()}
              disabled={disabled || processing}
              className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
              aria-label="Choose a photo from the gallery"
              title="Choose a photo"
            >
              <ImagePlus className="h-[18px] w-[18px]" />
            </button>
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
