import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  ArrowUp,
  AudioLines,
  Camera,
  FilePlus2,
  FileText,
  ImagePlus,
  Loader2,
  Mic,
  PhoneOff,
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
import { useVoiceBargeIn } from "@/hooks/useVoiceBargeIn";
import type { ExamProgramId } from "@/lib/exam-program";
import { TutorModeActions } from "@/components/tutor/TutorModeActions";
import {
  VOICE_CALL_AUTO_LISTEN_DELAY_MS,
  VOICE_CALL_RECONNECT_DELAYS_MS,
  classifyVoiceCallError,
  type VoiceCallState,
} from "@/lib/voice-call";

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
   * Call mode: starts a continuous hands-free voice call. Finalized speech
   * becomes the next tutor turn directly, and the call automatically listens
   * again once the tutor stops speaking. Omit to keep dictation behavior.
   */
  onVoiceSend?: (utterance: string) => void;
  /** Asked to hold/pause narration while a capture interrupts the tutor. */
  onVoiceStart?: () => void;
  onVoiceEnd?: () => void;
  /** True while the tutor is generating, drawing or narrating a reply. */
  tutorBusy?: boolean;
  /** True while actual tutor audio/loading is active and interruptible. */
  tutorSpeaking?: boolean;
  /** True while a live checkpoint is waiting for the student's board answer. */
  tutorCheckpoint?: boolean;
  /** True after a failed/interrupted tutor reply. */
  tutorError?: boolean;
  /** Reports idle/listening/thinking/speaking for the avatar director. */
  onVoiceCallStateChange?: (state: VoiceCallState) => void;
  /** Sends a Discuss / Teach-the-tutor flow prompt during any active lesson. */
  onModePrompt?: (prompt: string) => void;
  /** Topic label used to keep mode prompts relevant. */
  modeTopicContext?: string | null;
}

/**
 * One glass capsule does all the input work: type, talk, or attach. Camera,
 * photo and file live behind a single plus button that springs out a tray;
 * the microphone either dictates into the composer or, when the page supplies
 * onVoiceSend, runs a continuous hands-free call with the tutor.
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
  tutorBusy = false,
  tutorSpeaking = false,
  tutorCheckpoint = false,
  tutorError = false,
  onVoiceCallStateChange,
  onModePrompt,
  modeTopicContext = null,
}: TutorComposerProps) {
  const reduceMotion = useReducedMotion();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const callMode = Boolean(onVoiceSend);

  const [callActive, setCallActive] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [awaitingTutor, setAwaitingTutor] = useState(false);

  const callActiveRef = useRef(false);
  const callHeldRef = useRef(false);
  const reconnectAttemptRef = useRef(0);

  const onVoiceSendRef = useRef(onVoiceSend);
  const onVoiceStartRef = useRef(onVoiceStart);
  const onVoiceEndRef = useRef(onVoiceEnd);
  const onVoiceCallStateChangeRef = useRef(onVoiceCallStateChange);
  onVoiceSendRef.current = onVoiceSend;
  onVoiceStartRef.current = onVoiceStart;
  onVoiceEndRef.current = onVoiceEnd;
  onVoiceCallStateChangeRef.current = onVoiceCallStateChange;

  const submitVoiceTurn = (utterance: string) => {
    if (!onVoiceSendRef.current) return;
    reconnectAttemptRef.current = 0;
    setReconnecting(false);
    setAwaitingTutor(true);
    onVoiceSendRef.current(utterance);
  };
  const submitVoiceTurnRef = useRef(submitVoiceTurn);
  submitVoiceTurnRef.current = submitVoiceTurn;

  const speech = useWhiteboardSpeech({
    value,
    onChange,
    language,
    examProgramId,
    disabled: disabled || processing,
    transcribe,
    onSubmit: callMode ? (utterance) => submitVoiceTurnRef.current(utterance) : undefined,
    warmCapture: callMode && callActive,
  });
  const { toggle: toggleSpeech, cancel: cancelSpeech } = speech;
  const listening = speech.listening;

  const disabledOrProcessing = disabled || processing;
  const speechStatusRef = useRef(speech.status);
  const speechErrorRef = useRef(speech.error);
  const disabledOrProcessingRef = useRef(disabledOrProcessing);
  const tutorBusyRef = useRef(tutorBusy);
  const tutorCheckpointRef = useRef(tutorCheckpoint);
  speechStatusRef.current = speech.status;
  speechErrorRef.current = speech.error;
  disabledOrProcessingRef.current = disabledOrProcessing;
  tutorBusyRef.current = tutorBusy;
  tutorCheckpointRef.current = tutorCheckpoint;

  const startCapture = useCallback(() => {
    if (!callActiveRef.current || disabledOrProcessingRef.current) return;
    if (speechStatusRef.current !== "idle") return;
    callHeldRef.current = true;
    onVoiceStartRef.current?.();
    toggleSpeech();
  }, [toggleSpeech]);

  const endCall = useCallback(() => {
    callActiveRef.current = false;
    setCallActive(false);
    setReconnecting(false);
    setAwaitingTutor(false);
    reconnectAttemptRef.current = 0;
    cancelSpeech();
    if (callHeldRef.current) {
      callHeldRef.current = false;
      onVoiceEndRef.current?.();
    }
  }, [cancelSpeech]);

  // The hold lasts only for the active capture. Submission starts a fresh
  // turn (which clears the hold itself); cancellation/error releases the old
  // paused beat so the lesson can resume where it stopped.
  useEffect(() => {
    if (!callMode || !callHeldRef.current) return;
    if (speech.status === "idle") {
      callHeldRef.current = false;
      onVoiceEndRef.current?.();
    }
  }, [callMode, speech.status]);

  useEffect(() => {
    if (callMode || !callActiveRef.current) return;
    endCall();
  }, [callMode, endCall]);

  useEffect(
    () => () => {
      if (!callActiveRef.current && !callHeldRef.current) return;
      callActiveRef.current = false;
      if (callHeldRef.current) {
        callHeldRef.current = false;
        onVoiceEndRef.current?.();
      }
    },
    [],
  );

  // Once a voice turn is submitted the page enters thinking on its next
  // render. Hold off re-arming until that busy cycle has been observed so a
  // fast browser cannot start a second capture for the same utterance.
  useEffect(() => {
    if (!awaitingTutor) return;
    if (tutorBusy) {
      setAwaitingTutor(false);
      return;
    }
    const timer = window.setTimeout(() => setAwaitingTutor(false), 1_400);
    return () => window.clearTimeout(timer);
  }, [awaitingTutor, tutorBusy]);

  useEffect(() => {
    if (tutorBusy) reconnectAttemptRef.current = 0;
  }, [tutorBusy]);

  // Transient recognition/transcription failures reconnect with backoff.
  // Permission/hardware failures end the call immediately so the alert stays
  // visible and the student can fix the microphone before tapping again.
  useEffect(() => {
    if (!callMode || !callActive) {
      setReconnecting(false);
      return;
    }
    if (speech.status !== "idle" || !speech.error) {
      setReconnecting(false);
      return;
    }
    const action = classifyVoiceCallError(speech.error);
    if (
      action !== "reconnect" ||
      reconnectAttemptRef.current >= VOICE_CALL_RECONNECT_DELAYS_MS.length
    ) {
      callActiveRef.current = false;
      setCallActive(false);
      setReconnecting(false);
      setAwaitingTutor(false);
      return;
    }
    if (disabledOrProcessing || tutorBusy || tutorCheckpoint) {
      setReconnecting(false);
      return;
    }
    setReconnecting(true);
    const delay =
      VOICE_CALL_RECONNECT_DELAYS_MS[reconnectAttemptRef.current] ??
      VOICE_CALL_RECONNECT_DELAYS_MS[VOICE_CALL_RECONNECT_DELAYS_MS.length - 1];
    const timer = window.setTimeout(() => {
      if (!callActiveRef.current) return;
      if (disabledOrProcessingRef.current || tutorBusyRef.current || tutorCheckpointRef.current) {
        setReconnecting(false);
        return;
      }
      reconnectAttemptRef.current += 1;
      setReconnecting(false);
      startCapture();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    callActive,
    callMode,
    disabledOrProcessing,
    speech.error,
    speech.status,
    startCapture,
    tutorBusy,
    tutorCheckpoint,
  ]);

  // Barge-in: the student can start speaking at any point while the tutor's
  // audio is playing. The monitor only runs while recognition is idle, so the
  // generated voice itself is never fed into transcription.
  const handleBargeIn = () => {
    if (!callMode || !callActiveRef.current) return;
    if (disabledOrProcessingRef.current) return;
    if (speechStatusRef.current !== "idle" || speechErrorRef.current) return;
    startCapture();
  };
  const bargeInEnabled = Boolean(
    callMode &&
      callActive &&
      tutorSpeaking &&
      !tutorCheckpoint &&
      !disabledOrProcessing &&
      speech.status === "idle" &&
      !speech.error &&
      !reconnecting,
  );
  useVoiceBargeIn({ enabled: bargeInEnabled, onBargeIn: handleBargeIn });

  const autoListenBlocked =
    !callMode ||
    !callActive ||
    disabledOrProcessing ||
    tutorBusy ||
    tutorSpeaking ||
    tutorCheckpoint ||
    reconnecting ||
    awaitingTutor ||
    Boolean(speech.error) ||
    speech.status !== "idle";
  const autoListenBlockedRef = useRef(autoListenBlocked);
  autoListenBlockedRef.current = autoListenBlocked;

  // Hands-free turn loop: whenever the tutor is settled and no capture is in
  // flight, arm the microphone again after a short settle. Empty/silent turns
  // return to idle and are re-armed here too.
  useEffect(() => {
    if (autoListenBlocked) return;
    const timer = window.setTimeout(() => {
      if (autoListenBlockedRef.current) return;
      startCapture();
    }, VOICE_CALL_AUTO_LISTEN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [autoListenBlocked, startCapture]);

  let callState: VoiceCallState = "idle";
  if (callMode && callActive) {
    if (listening) callState = "listening";
    else if (reconnecting) callState = "reconnecting";
    else if (speech.transcribing) callState = "transcribing";
    else if (tutorSpeaking) callState = "speaking";
    else if (tutorCheckpoint) callState = "checkpoint";
    else if (tutorBusy || awaitingTutor) callState = "thinking";
    else callState = "listening";
  }

  useEffect(() => {
    onVoiceCallStateChangeRef.current?.(callState);
  }, [callState]);

  useEffect(
    () => () => {
      onVoiceCallStateChangeRef.current?.("idle");
    },
    [],
  );

  const handleMic = () => {
    if (!callMode) {
      toggleSpeech();
      return;
    }
    if (callActiveRef.current) {
      endCall();
      return;
    }
    if (disabledOrProcessing) return;
    callActiveRef.current = true;
    setCallActive(true);
    setReconnecting(false);
    setAwaitingTutor(false);
    reconnectAttemptRef.current = 0;
    startCapture();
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

  const callStatusTitle =
    callState === "speaking"
      ? "Voice call · Speaking"
      : callState === "thinking"
        ? "Voice call · Thinking"
        : callState === "transcribing"
          ? "Voice call · Thinking"
          : callState === "checkpoint"
            ? "Voice call · Checkpoint"
            : callState === "reconnecting"
              ? "Voice call · Reconnecting"
              : "Voice call · Listening";
  const callStatusDetail =
    callState === "speaking"
      ? "Interrupt anytime — just start talking."
      : callState === "thinking" || callState === "transcribing"
        ? "Working through your question…"
        : callState === "checkpoint"
          ? "Answer the checkpoint on the board and the call will continue."
          : callState === "reconnecting"
            ? "Hold on — restoring the voice connection."
            : speech.interim
              ? `“${speech.interim}”`
              : tutorError
                ? "Last reply was interrupted — ask again."
                : "Speak naturally, then pause when you are done.";
  const showCallAlert = Boolean(speech.error) && (!callActive || !reconnecting);
  const callActiveStyles =
    "bg-destructive text-destructive-foreground shadow-sm ring-2 ring-destructive/20 hover:bg-destructive/90";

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

      {callMode ? (
        <>
          {callActive && (
            <div
              role="status"
              aria-live="polite"
              data-voice-call-status={callState}
              className={cn(
                "flex items-start gap-2 rounded-2xl border px-2.5 py-1.5 text-[11px] leading-snug",
                callState === "speaking"
                  ? "border-primary/30 bg-primary/[0.06] text-foreground/90"
                  : callState === "reconnecting"
                    ? "border-amber-500/35 bg-amber-500/[0.07] text-foreground/90"
                    : "border-primary/25 bg-primary/[0.05] text-foreground/85",
              )}
            >
              {callState === "listening" ? (
                <span className="relative mt-1 flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive/50" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-destructive" />
                </span>
              ) : callState === "speaking" ? (
                <AudioLines
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                  aria-hidden="true"
                />
              ) : callState === "checkpoint" ? (
                <Mic className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              ) : (
                <Loader2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary"
                  aria-hidden="true"
                />
              )}
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-foreground/90">{callStatusTitle}</span>
                <span className="block truncate text-[10.5px] text-muted-foreground">
                  {callStatusDetail}
                </span>
              </span>
              {speech.listening && (
                <button
                  type="button"
                  onClick={() => toggleSpeech()}
                  aria-label="Finish speaking and send now"
                  title="Finish speaking and send this turn now"
                  className="mt-0.5 inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-primary/30 bg-background/75 px-2 text-[10px] font-semibold text-primary transition-colors hover:bg-primary/10 active:scale-95"
                >
                  <ArrowUp className="h-3 w-3" aria-hidden="true" />
                  Send now
                </button>
              )}
            </div>
          )}
          {showCallAlert && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border border-destructive/35 bg-destructive/[0.07] px-2.5 py-1.5 text-[11px] leading-snug text-destructive"
            >
              <Mic className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">{speech.error}</span>
              <button
                type="button"
                onClick={speech.dismissFeedback}
                className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-destructive/80 hover:bg-destructive/10"
                aria-label="Dismiss voice message"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          )}
        </>
      ) : (
        (() => {
          const voiceMessage = speech.error
            ? speech.error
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
              {speech.transcribing ? (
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
        })()
      )}

      <div
        className={cn(
          "glass-card relative rounded-[26px] border-border/60 p-1.5",
          callMode ? callActive && "ring-2 ring-destructive/15" : false,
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

        {onModePrompt && (
          <div className="px-1 pb-1 pt-0.5" data-whiteboard-mode-actions="">
            <TutorModeActions
              onPrompt={onModePrompt}
              disabled={disabled || processing}
              compact
              topicContext={modeTopicContext}
            />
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
                disabled={
                  callMode ? !callActive && (disabled || processing) : disabled || processing
                }
                className={cn(
                  "grid h-9 w-9 place-items-center rounded-full transition-colors disabled:opacity-40",
                  callMode
                    ? callActive
                      ? callActiveStyles
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    : speech.transcribing
                      ? "bg-primary/12 text-primary"
                      : listening
                        ? "bg-destructive/12 text-destructive"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
                aria-label={
                  callMode
                    ? callActive
                      ? "End voice call"
                      : "Start voice call"
                    : speech.transcribing
                      ? "Cancel voice transcription"
                      : listening
                        ? "Mute the microphone"
                        : "Unmute the microphone"
                }
                aria-pressed={callMode ? callActive : listening}
                title={
                  callMode
                    ? callActive
                      ? "End voice call"
                      : "Start a voice call — talk naturally and interrupt anytime"
                    : speech.transcribing
                      ? "Transcribing… tap to cancel"
                      : listening
                        ? "Listening… tap to stop"
                        : "Voice input"
                }
              >
                {callMode ? (
                  callActive ? (
                    <PhoneOff className="h-[17px] w-[17px]" aria-hidden="true" />
                  ) : (
                    <Mic className="h-[18px] w-[18px]" aria-hidden="true" />
                  )
                ) : speech.transcribing ? (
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
