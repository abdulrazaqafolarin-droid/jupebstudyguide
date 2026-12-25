import { useCallback, useEffect, useRef, useState } from "react";
import type { ExamProgramId } from "@/lib/exam-program";
import {
  baseAudioMimeType,
  canUseRecorder,
  classifySpeechError,
  cleanTranscriptText,
  cleanVoiceErrorMessage,
  collectSpeechResult,
  hasSpeechSupport,
  preferredRecordingMimeType,
  recorderErrorMessage,
  speechLocaleForLanguage,
  speechRecognitionConstructor,
  type SpeechRecognitionConstructor,
  type SpeechRecognitionLike,
} from "@/lib/speech-input";
import { transcribeSpeechAudio } from "@/lib/speech-transcription";

export type WhiteboardSpeechStatus = "idle" | "listening" | "recording" | "transcribing";

export type WhiteboardTranscriber = (
  audio: Blob,
  mimeType: string,
  options: { examProgramId?: ExamProgramId; language?: string; signal?: AbortSignal },
) => Promise<string>;

export interface UseWhiteboardSpeechOptions {
  value: string;
  onChange: (next: string) => void;
  language?: string | null;
  examProgramId?: ExamProgramId;
  disabled?: boolean;
  /** Injectable for tests; production uses authenticated server transcription. */
  transcribe?: WhiteboardTranscriber;
}

const MAX_RECORDING_MS = 60_000;
const RECOGNITION_STOP_FALLBACK_MS = 1_600;

/**
 * Whiteboard voice input: browser streaming recognition when available,
 * automatic MediaRecorder + server transcription fallback when it is not.
 * The hook appends finalized text to the caller's value and exposes live
 * interim captions, permission/network errors and a cancelling transcribe
 * state so every composer can share the same voice behaviour.
 */
export function useWhiteboardSpeech({
  value,
  onChange,
  language,
  examProgramId = "jupeb",
  disabled = false,
  transcribe,
}: UseWhiteboardSpeechOptions) {
  const [supported, setSupported] = useState(false);
  const [status, setStatus] = useState<WhiteboardSpeechStatus>("idle");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const statusRef = useRef<WhiteboardSpeechStatus>("idle");
  const modeRef = useRef<"recognition" | "recorder" | null>(null);
  const sessionRef = useRef(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recognitionWatchdogRef = useRef<number | null>(null);
  const stopRecognitionRef = useRef<(() => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderWatchdogRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef("audio/webm");
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const finalRef = useRef("");
  const interimRef = useRef("");

  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const languageRef = useRef(language);
  const examProgramIdRef = useRef(examProgramId);
  const transcribeRef = useRef<WhiteboardTranscriber>(transcribe ?? transcribeSpeechAudio);
  const disabledRef = useRef(disabled);
  valueRef.current = value;
  onChangeRef.current = onChange;
  languageRef.current = language;
  examProgramIdRef.current = examProgramId;
  transcribeRef.current = transcribe ?? transcribeSpeechAudio;
  disabledRef.current = disabled;

  const updateStatus = useCallback((next: WhiteboardSpeechStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const clearRecognitionWatchdog = useCallback(() => {
    if (recognitionWatchdogRef.current != null) {
      window.clearTimeout(recognitionWatchdogRef.current);
      recognitionWatchdogRef.current = null;
    }
  }, []);

  const clearRecorderWatchdog = useCallback(() => {
    if (recorderWatchdogRef.current != null) {
      window.clearTimeout(recorderWatchdogRef.current);
      recorderWatchdogRef.current = null;
    }
  }, []);

  const stopStreamTracks = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Track already stopped.
      }
    });
  }, []);

  const commitText = useCallback((raw: string): boolean => {
    const clean = cleanTranscriptText(raw, 2000);
    if (!clean) return false;
    const current = valueRef.current;
    const next = `${current}${current.trim() ? " " : ""}${clean}`;
    valueRef.current = next;
    onChangeRef.current(next);
    return true;
  }, []);

  const transcribeBlob = useCallback(
    async (blob: Blob, mimeType: string, session: number) => {
      if (session !== sessionRef.current) return;
      modeRef.current = null;
      updateStatus("transcribing");
      if (mountedRef.current) {
        setInterim("");
        setNotice(null);
      }
      const controller = new AbortController();
      transcribeAbortRef.current = controller;
      try {
        const raw = await transcribeRef.current(blob, mimeType, {
          examProgramId: examProgramIdRef.current,
          language: languageRef.current ?? undefined,
          signal: controller.signal,
        });
        if (session !== sessionRef.current || controller.signal.aborted) return;
        const clean = cleanTranscriptText(raw);
        if (!clean) {
          throw new Error("I couldn't make out any words in that recording. Tap the microphone and try again.");
        }
        commitText(clean);
        updateStatus("idle");
        if (mountedRef.current) setError(null);
      } catch (caught) {
        if (session !== sessionRef.current) return;
        if (controller.signal.aborted) return;
        if (caught instanceof Error && caught.name === "AbortError") return;
        updateStatus("idle");
        if (mountedRef.current) {
          setNotice(null);
          setInterim("");
          setError(cleanVoiceErrorMessage(caught));
        }
      } finally {
        if (transcribeAbortRef.current === controller) transcribeAbortRef.current = null;
      }
    },
    [commitText, updateStatus],
  );

  const beginRecorder = useCallback(
    async (session: number, fallbackNotice?: string) => {
      if (session !== sessionRef.current) return;
      if (mountedRef.current) setError(null);
      if (!canUseRecorder()) {
        modeRef.current = null;
        updateStatus("idle");
        if (mountedRef.current) {
          setNotice(null);
          setError("Voice recording isn't supported in this browser. Type your message instead.");
        }
        return;
      }
      modeRef.current = "recorder";
      updateStatus("recording");
      if (mountedRef.current) {
        setInterim("");
        if (fallbackNotice) setNotice(fallbackNotice);
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (caught) {
        if (session !== sessionRef.current) return;
        modeRef.current = null;
        updateStatus("idle");
        if (mountedRef.current) {
          setNotice(null);
          setError(recorderErrorMessage(caught));
        }
        return;
      }
      if (session !== sessionRef.current || modeRef.current !== "recorder" || disabledRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const RecorderCtor = window.MediaRecorder;
      const mime = preferredRecordingMimeType(
        typeof RecorderCtor.isTypeSupported === "function"
          ? RecorderCtor.isTypeSupported.bind(RecorderCtor)
          : null,
      );
      let recorder: MediaRecorder;
      try {
        recorder = mime ? new RecorderCtor(stream, { mimeType: mime }) : new RecorderCtor(stream);
      } catch {
        try {
          recorder = new RecorderCtor(stream);
        } catch (caught) {
          stopStreamTracks();
          modeRef.current = null;
          updateStatus("idle");
          if (mountedRef.current) {
            setNotice(null);
            setError(recorderErrorMessage(caught));
          }
          return;
        }
      }
      recorderRef.current = recorder;
      mimeRef.current = recorder.mimeType || mime || "audio/webm";
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        if (session !== sessionRef.current || recorderRef.current !== recorder) return;
        clearRecorderWatchdog();
        sessionRef.current += 1;
        recorderRef.current = null;
        modeRef.current = null;
        chunksRef.current = [];
        stopStreamTracks();
        updateStatus("idle");
        if (mountedRef.current) {
          setInterim("");
          setNotice(null);
          setError("Voice recording was interrupted. Tap the microphone to try again.");
        }
      };
      recorder.onstop = () => {
        if (session !== sessionRef.current || recorderRef.current !== recorder) return;
        clearRecorderWatchdog();
        recorderRef.current = null;
        stopStreamTracks();
        const chunks = chunksRef.current;
        chunksRef.current = [];
        if (!chunks.length && !recorder.mimeType) {
          modeRef.current = null;
          updateStatus("idle");
          if (mountedRef.current) {
            setInterim("");
            setError("No audio was captured. Check your microphone and try again.");
          }
          return;
        }
        const type = baseAudioMimeType(mimeRef.current);
        const blob = chunks.length === 1 ? chunks[0] : new Blob(chunks, { type });
        if (!blob.size) {
          modeRef.current = null;
          updateStatus("idle");
          if (mountedRef.current) {
            setInterim("");
            setError("No audio was captured. Check your microphone and try again.");
          }
          return;
        }
        void transcribeBlob(blob, type, session);
      };
      try {
        recorder.start();
      } catch (caught) {
        clearRecorderWatchdog();
        recorderRef.current = null;
        modeRef.current = null;
        chunksRef.current = [];
        stopStreamTracks();
        updateStatus("idle");
        if (mountedRef.current) {
          setNotice(null);
          setError(recorderErrorMessage(caught));
        }
        return;
      }
      recorderWatchdogRef.current = window.setTimeout(() => {
        if (recorderRef.current === recorder && recorder.state !== "inactive") {
          try {
            recorder.stop();
          } catch {
            // Recorder already stopped.
          }
        }
      }, MAX_RECORDING_MS);
    },
    [clearRecorderWatchdog, stopStreamTracks, transcribeBlob, updateStatus],
  );

  const startRecognition = useCallback(
    (Recognition: SpeechRecognitionConstructor, session: number) => {
      let recognition: SpeechRecognitionLike;
      try {
        recognition = new Recognition();
      } catch {
        void beginRecorder(session, "Browser speech couldn't start — switching to recorded voice input.");
        return;
      }
      modeRef.current = "recognition";
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = speechLocaleForLanguage(languageRef.current);

      const active = () =>
        session === sessionRef.current &&
        modeRef.current === "recognition" &&
        recognitionRef.current === recognition;

      const finish = () => {
        if (!active()) return;
        clearRecognitionWatchdog();
        recognitionRef.current = null;
        modeRef.current = null;
        stopRecognitionRef.current = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        const text = [finalRef.current, interimRef.current].filter(Boolean).join(" ");
        finalRef.current = "";
        interimRef.current = "";
        updateStatus("idle");
        if (mountedRef.current) {
          setInterim("");
          setNotice(null);
        }
        commitText(text);
      };

      stopRecognitionRef.current = () => {
        if (!active()) return;
        try {
          recognition.stop();
        } catch {
          finish();
          return;
        }
        if (!active()) return;
        clearRecognitionWatchdog();
        recognitionWatchdogRef.current = window.setTimeout(() => {
          if (!active()) return;
          try {
            recognition.abort();
          } catch {
            // Recognition already ended.
          }
          finish();
        }, RECOGNITION_STOP_FALLBACK_MS);
      };

      recognition.onresult = (event) => {
        if (!active()) return;
        const result = collectSpeechResult(event);
        finalRef.current = result.finalText;
        interimRef.current = result.interimText;
        if (mountedRef.current) {
          setInterim([result.finalText, result.interimText].filter(Boolean).join(" ").trim());
        }
      };

      recognition.onerror = (event) => {
        if (!active()) return;
        const failure = classifySpeechError(event?.error);
        if (failure.kind === "ignore") return;
        clearRecognitionWatchdog();
        recognitionRef.current = null;
        modeRef.current = null;
        stopRecognitionRef.current = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try {
          recognition.abort();
        } catch {
          // Recognition already ended.
        }
        const pending = [finalRef.current, interimRef.current].filter(Boolean).join(" ");
        finalRef.current = "";
        interimRef.current = "";
        if (failure.kind === "fallback") {
          if (pending) {
            updateStatus("idle");
            if (mountedRef.current) {
              setInterim("");
              setNotice(null);
            }
            commitText(pending);
            return;
          }
          if (mountedRef.current) {
            setInterim("");
            setNotice(null);
          }
          void beginRecorder(session, failure.message);
          return;
        }
        updateStatus("idle");
        if (mountedRef.current) {
          setInterim("");
          setNotice(null);
          setError(failure.message);
        }
      };

      recognition.onend = () => {
        if (!active()) return;
        finish();
      };

      try {
        if (mountedRef.current) {
          setNotice(null);
          setInterim("");
        }
        recognition.start();
      } catch {
        clearRecognitionWatchdog();
        recognitionRef.current = null;
        modeRef.current = null;
        stopRecognitionRef.current = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try {
          recognition.abort();
        } catch {
          // Nothing started.
        }
        void beginRecorder(session, "Browser speech couldn't start — switching to recorded voice input.");
      }
    },
    [beginRecorder, clearRecognitionWatchdog, commitText, updateStatus],
  );

  const cancelCurrent = useCallback(() => {
    sessionRef.current += 1;
    clearRecognitionWatchdog();
    clearRecorderWatchdog();
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    stopRecognitionRef.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // Already ended.
      }
    }
    modeRef.current = null;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Already stopped.
        }
      }
    }
    chunksRef.current = [];
    stopStreamTracks();
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
    finalRef.current = "";
    interimRef.current = "";
    updateStatus("idle");
    if (mountedRef.current) setInterim("");
  }, [clearRecognitionWatchdog, clearRecorderWatchdog, stopStreamTracks, updateStatus]);

  const toggle = useCallback(() => {
    const current = statusRef.current;
    if (current === "listening") {
      stopRecognitionRef.current?.();
      return;
    }
    if (current === "recording") {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          cancelCurrent();
        }
      } else {
        // Permission prompt still pending: cancel cleanly without transcribing.
        cancelCurrent();
      }
      return;
    }
    if (current === "transcribing") {
      cancelCurrent();
      return;
    }
    if (disabledRef.current) return;
    if (mountedRef.current) {
      setError(null);
      setNotice(null);
      setInterim("");
    }
    finalRef.current = "";
    interimRef.current = "";
    const session = sessionRef.current + 1;
    sessionRef.current = session;
    const Recognition = speechRecognitionConstructor();
    if (Recognition) {
      updateStatus("listening");
      startRecognition(Recognition, session);
      return;
    }
    if (canUseRecorder()) {
      if (mountedRef.current) {
        setNotice("Recording your voice — tap the microphone again to finish.");
      }
      void beginRecorder(session);
      return;
    }
    if (mountedRef.current) {
      setError("Voice input isn't supported in this browser. Type your message instead.");
    }
  }, [beginRecorder, cancelCurrent, startRecognition, updateStatus]);

  const dismissFeedback = useCallback(() => {
    if (mountedRef.current) {
      setError(null);
      setNotice(null);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    setSupported(hasSpeechSupport());
    return () => {
      mountedRef.current = false;
      cancelCurrent();
    };
  }, [cancelCurrent]);

  useEffect(() => {
    if (disabled) cancelCurrent();
  }, [cancelCurrent, disabled]);

  return {
    supported,
    status,
    listening: status === "listening" || status === "recording",
    transcribing: status === "transcribing",
    interim,
    error,
    notice,
    toggle,
    cancel: cancelCurrent,
    dismissFeedback,
  };
}
