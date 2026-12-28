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
import { rmsFromByteTimeDomain } from "@/lib/voice-activity";
import { VOICE_CALL_ENDPOINT_SILENCE_MS } from "@/lib/voice-call";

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
  /**
   * Call mode: finalized speech becomes a complete voice turn directly instead
   * of being appended to the composer's text value.
   */
  onSubmit?: (utterance: string) => void;
  /**
   * Keep the microphone stream and AudioContext alive between call turns so
   * re-arming never waits for getUserMedia or a fresh audio graph.
   */
  warmCapture?: boolean;
}

const MAX_RECORDING_MS = 60_000;
const RECOGNITION_STOP_FALLBACK_MS = 1_600;
const SILENCE_STOP_MS = VOICE_CALL_ENDPOINT_SILENCE_MS;
const SILENCE_POLL_MS = 50;
const SILENCE_RMS_THRESHOLD = 0.035;
/** Give up on a silent call-mode recording instead of sending dead air. */
const SILENCE_EMPTY_TIMEOUT_MS = 10_000;
/** Without WebAudio the recorder cannot hear a pause; bound the call turn instead. */
const NO_AUDIO_MONITOR_CALL_MAX_MS = 12_000;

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
  onSubmit,
  warmCapture = false,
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
  const captionRef = useRef<SpeechRecognitionLike | null>(null);
  const captionActiveRef = useRef(false);
  const captionFinalRef = useRef("");
  const captionRestartRef = useRef<number | null>(null);
  const trackCleanupRef = useRef<(() => void) | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderWatchdogRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** Reusable call stream; kept alive while warm capture is active and idle. */
  const warmStreamRef = useRef<MediaStream | null>(null);
  const warmAudioContextRef = useRef<AudioContext | null>(null);
  const warmCaptureRef = useRef(warmCapture);
  warmCaptureRef.current = warmCapture;
  const chunksRef = useRef<Blob[]>([]);
  const discardSessionsRef = useRef<Set<number>>(new Set());
  const mimeRef = useRef("audio/webm");
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const silenceCleanupRef = useRef<(() => void) | null>(null);
  const finalRef = useRef("");
  const interimRef = useRef("");

  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onSubmitRef = useRef(onSubmit);
  const languageRef = useRef(language);
  const examProgramIdRef = useRef(examProgramId);
  const transcribeRef = useRef<WhiteboardTranscriber>(transcribe ?? transcribeSpeechAudio);
  const disabledRef = useRef(disabled);
  valueRef.current = value;
  onChangeRef.current = onChange;
  onSubmitRef.current = onSubmit;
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

  const releaseWarmCapture = useCallback(() => {
    const context = warmAudioContextRef.current;
    warmAudioContextRef.current = null;
    if (context && context.state !== "closed") {
      try {
        void context.close().catch(() => undefined);
      } catch {
        // Context already closed.
      }
    }
    const stream = warmStreamRef.current;
    warmStreamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Track already stopped.
        }
      });
    }
  }, []);

  const stopStreamTracks = useCallback(
    (options?: { keepWarm?: boolean }) => {
      const cleanup = trackCleanupRef.current;
      trackCleanupRef.current = null;
      cleanup?.();
      const stream = streamRef.current;
      streamRef.current = null;
      if (!stream) return;
      if (options?.keepWarm && warmCaptureRef.current && warmStreamRef.current === stream) {
        return;
      }
      if (warmStreamRef.current === stream) warmStreamRef.current = null;
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Track already stopped.
        }
      });
    },
    [],
  );

  /**
   * Browser SpeechRecognition is only an optional live-caption layer while a
   * recording is in progress. Final turns always come from server
   * transcription of the recorded clip, matching the reference tutor.
   */
  const stopCaptions = useCallback(() => {
    captionActiveRef.current = false;
    captionFinalRef.current = "";
    if (captionRestartRef.current != null) {
      window.clearTimeout(captionRestartRef.current);
      captionRestartRef.current = null;
    }
    const recognition = captionRef.current;
    captionRef.current = null;
    if (!recognition) return;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    try {
      recognition.abort();
    } catch {
      // Caption recognition already ended.
    }
  }, []);

  const startCaptions = useCallback(
    (Recognition: SpeechRecognitionConstructor, session: number) => {
      stopCaptions();
      captionActiveRef.current = true;

      const stillRecording = () =>
        captionActiveRef.current &&
        session === sessionRef.current &&
        modeRef.current === "recorder";

      function launch() {
        if (!stillRecording()) return;
        let recognition: SpeechRecognitionLike;
        try {
          recognition = new Recognition();
        } catch {
          captionActiveRef.current = false;
          return;
        }
        captionRef.current = recognition;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = speechLocaleForLanguage(languageRef.current);
        let segmentFinal = "";
        let restarted = false;

        const isCurrent = () =>
          captionRef.current === recognition && stillRecording();

        const restart = () => {
          if (restarted || !isCurrent()) return;
          restarted = true;
          captionRef.current = null;
          captionFinalRef.current = [captionFinalRef.current, segmentFinal]
            .filter(Boolean)
            .join(" ")
            .trim();
          if (captionRestartRef.current != null) {
            window.clearTimeout(captionRestartRef.current);
          }
          // Some browsers end continuous recognition after a pause. Restart
          // quietly while the recorder is still capturing the same turn.
          captionRestartRef.current = window.setTimeout(() => {
            captionRestartRef.current = null;
            launch();
          }, 80);
        };

        recognition.onresult = (event) => {
          if (!isCurrent()) return;
          const result = collectSpeechResult(event);
          segmentFinal = result.finalText;
          const combined = [captionFinalRef.current, segmentFinal, result.interimText]
            .filter(Boolean)
            .join(" ")
            .trim();
          if (mountedRef.current) setInterim(combined);
        };

        recognition.onerror = (event) => {
          if (!isCurrent()) return;
          const failure = classifySpeechError(event?.error);
          if (failure.kind === "ignore") return;
          // Caption loss must never interrupt the authoritative recording.
          captionActiveRef.current = false;
          captionRef.current = null;
          recognition.onresult = null;
          recognition.onerror = null;
          recognition.onend = null;
          try {
            recognition.abort();
          } catch {
            // Caption recognition already ended.
          }
        };

        recognition.onend = () => {
          if (!isCurrent()) return;
          restart();
        };

        try {
          recognition.start();
        } catch {
          captionActiveRef.current = false;
          captionRef.current = null;
          recognition.onresult = null;
          recognition.onerror = null;
          recognition.onend = null;
        }
      }

      launch();
    },
    [stopCaptions],
  );

  const stopSilenceMonitor = useCallback(() => {
    const cleanup = silenceCleanupRef.current;
    silenceCleanupRef.current = null;
    cleanup?.();
  }, []);

  /**
   * Call-mode recorders need an endpoint when the browser has no streaming
   * recognition (notably Android WebView). Watch the microphone level and end
   * the turn after the speaker has said something and then paused. Without
   * WebAudio we simply fall back to tap-to-finish.
   */
  const startSilenceMonitor = useCallback(
    (stream: MediaStream, recorder: MediaRecorder, session: number): boolean => {
      stopSilenceMonitor();
      if (typeof window === "undefined") return false;
      const AudioCtor =
        window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return false;
      let context: AudioContext;
      let ownsContext = true;
      const warmContext = warmCaptureRef.current ? warmAudioContextRef.current : null;
      if (warmContext && warmContext.state !== "closed") {
        context = warmContext;
        ownsContext = false;
      } else {
        try {
          context = new AudioCtor();
        } catch {
          return false;
        }
        if (warmCaptureRef.current) {
          warmAudioContextRef.current = context;
          ownsContext = false;
        }
      }
      let source: MediaStreamAudioSourceNode | null = null;
      let analyser: AnalyserNode | null = null;
      let silentGain: GainNode | null = null;
      let timer: number | null = null;
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (timer != null) window.clearInterval(timer);
        try {
          source?.disconnect();
        } catch {
          // Already disconnected.
        }
        try {
          analyser?.disconnect();
        } catch {
          // Already disconnected.
        }
        try {
          silentGain?.disconnect();
        } catch {
          // Already disconnected.
        }
        if (ownsContext) {
          try {
            void context.close().catch(() => undefined);
          } catch {
            // Already closed.
          }
        }
      };
      try {
        source = context.createMediaStreamSource(stream);
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        // A silent sink keeps the analyser graph pulled by the audio engine
        // without routing the student's microphone back into the speakers.
        silentGain = context.createGain();
        silentGain.gain.value = 0;
        source.connect(analyser);
        analyser.connect(silentGain);
        silentGain.connect(context.destination);
        if (context.state === "suspended") {
          void context.resume().catch(() => undefined);
        }
      } catch {
        cleanup();
        return false;
      }
      const samples = new Uint8Array(analyser.fftSize);
      const startedAt = performance.now();
      let heardSpeech = false;
      let lastSpeechAt = startedAt;
      timer = window.setInterval(() => {
        if (
          session !== sessionRef.current ||
          recorderRef.current !== recorder ||
          modeRef.current !== "recorder"
        ) {
          cleanup();
          if (silenceCleanupRef.current === cleanup) silenceCleanupRef.current = null;
          return;
        }
        analyser.getByteTimeDomainData(samples);
        const rms = rmsFromByteTimeDomain(samples);
        const now = performance.now();
        if (rms >= SILENCE_RMS_THRESHOLD) {
          heardSpeech = true;
          lastSpeechAt = now;
        }
        if (!heardSpeech && now - startedAt >= SILENCE_EMPTY_TIMEOUT_MS) {
          const monitorLive = context.state === "running";
          cleanup();
          if (silenceCleanupRef.current === cleanup) silenceCleanupRef.current = null;
          if (!monitorLive) {
            // The meter could not observe the microphone (blocked/suspended).
            // Let the real recording finish and transcribe instead of looping
            // forever on discarded "silent" clips.
            if (recorder.state !== "inactive") {
              try {
                recorder.stop();
              } catch {
                // Recorder already stopped; onstop will clean up.
              }
            }
            return;
          }
          // Nothing was said: cancel the clip without sending silence to the
          // transcription service. Call mode will arm listening again.
          discardSessionsRef.current.add(session);
          if (recorder.state !== "inactive") {
            try {
              recorder.stop();
            } catch {
              // Recorder already stopped; onstop will clean up.
            }
          }
          return;
        }
        if (heardSpeech && now - lastSpeechAt >= SILENCE_STOP_MS) {
          cleanup();
          if (silenceCleanupRef.current === cleanup) silenceCleanupRef.current = null;
          if (recorder.state !== "inactive") {
            try {
              recorder.stop();
            } catch {
              // Recorder already stopped; onstop still finishes the turn.
            }
          }
        }
      }, SILENCE_POLL_MS);
      silenceCleanupRef.current = cleanup;
      return true;
    },
    [stopSilenceMonitor],
  );

  const commitText = useCallback((raw: string): boolean => {
    const clean = cleanTranscriptText(raw, 2000);
    if (!clean) return false;
    const submit = onSubmitRef.current;
    if (submit) {
      submit(clean);
      return true;
    }
    const current = valueRef.current;
    const next = `${current}${current.trim() ? " " : ""}${clean}`;
    valueRef.current = next;
    onChangeRef.current(next);
    return true;
  }, []);

  const transcribeBlob = useCallback(
    async (blob: Blob, mimeType: string, session: number) => {
      if (session !== sessionRef.current) return;
      stopSilenceMonitor();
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
    [commitText, stopSilenceMonitor, updateStatus],
  );

  const beginRecorder = useCallback(
    async (session: number, captions?: SpeechRecognitionConstructor | null) => {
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
        setNotice(
          onSubmitRef.current ? null : "Recording your voice — tap the microphone again to finish.",
        );
      }
      const warmCandidate = warmCaptureRef.current ? warmStreamRef.current : null;
      const warmTracks = warmCandidate
        ? typeof warmCandidate.getAudioTracks === "function"
          ? warmCandidate.getAudioTracks()
          : warmCandidate.getTracks()
        : [];
      const warmUsable = Boolean(
        warmCandidate &&
          warmTracks.length > 0 &&
          warmTracks.every((track) => track.readyState !== "ended"),
      );
      let stream: MediaStream;
      if (warmUsable && warmCandidate) {
        stream = warmCandidate;
      } else {
        if (warmCandidate) releaseWarmCapture();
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
      }
      if (session !== sessionRef.current || modeRef.current !== "recorder" || disabledRef.current) {
        if (stream === warmStreamRef.current) releaseWarmCapture();
        else stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (warmCaptureRef.current) {
        if (warmStreamRef.current && warmStreamRef.current !== stream) {
          releaseWarmCapture();
        }
        warmStreamRef.current = stream;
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
        recorder = new RecorderCtor(
          stream,
          mime ? { mimeType: mime, audioBitsPerSecond: 48_000 } : { audioBitsPerSecond: 48_000 },
        );
      } catch {
        try {
          recorder = mime ? new RecorderCtor(stream, { mimeType: mime }) : new RecorderCtor(stream);
        } catch (caught) {
          stopStreamTracks();
          releaseWarmCapture();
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

      const failRecorder = (message: string) => {
        if (session !== sessionRef.current || recorderRef.current !== recorder) return;
        stopSilenceMonitor();
        stopCaptions();
        clearRecorderWatchdog();
        sessionRef.current += 1;
        recorderRef.current = null;
        modeRef.current = null;
        chunksRef.current = [];
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== "inactive") {
          try {
            recorder.stop();
          } catch {
            // Recorder already stopped.
          }
        }
        stopStreamTracks();
        releaseWarmCapture();
        updateStatus("idle");
        if (mountedRef.current) {
          setInterim("");
          setNotice(null);
          setError(message);
        }
      };

      const endedListeners: Array<{ track: MediaStreamTrack; listener: () => void }> = [];
      for (const track of stream.getTracks()) {
        if (typeof track.addEventListener !== "function") continue;
        const listener = () =>
          failRecorder("Microphone recording stopped unexpectedly. Please try again.");
        track.addEventListener("ended", listener);
        endedListeners.push({ track, listener });
      }
      trackCleanupRef.current = () => {
        for (const { track, listener } of endedListeners) {
          try {
            track.removeEventListener("ended", listener);
          } catch {
            // Track or listener already gone.
          }
        }
      };

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        failRecorder("Microphone recording stopped unexpectedly. Please try again.");
      };
      recorder.onstop = () => {
        if (session !== sessionRef.current || recorderRef.current !== recorder) return;
        stopSilenceMonitor();
        stopCaptions();
        clearRecorderWatchdog();
        recorderRef.current = null;
        stopStreamTracks({ keepWarm: warmCaptureRef.current });
        const chunks = chunksRef.current;
        chunksRef.current = [];
        if (discardSessionsRef.current.delete(session)) {
          modeRef.current = null;
          updateStatus("idle");
          if (mountedRef.current) {
            setInterim("");
            setNotice(null);
            setError(null);
          }
          return;
        }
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
        stopSilenceMonitor();
        clearRecorderWatchdog();
        recorderRef.current = null;
        modeRef.current = null;
        chunksRef.current = [];
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        stopStreamTracks();
        releaseWarmCapture();
        updateStatus("idle");
        if (mountedRef.current) {
          setNotice(null);
          setError(recorderErrorMessage(caught));
        }
        return;
      }
      if (captions) startCaptions(captions, session);
      const callModeRecorder = Boolean(onSubmitRef.current);
      const monitorStarted =
        callModeRecorder && startSilenceMonitor(stream, recorder, session);
      // Fallback when WebAudio cannot meter the mic: end the call turn after a
      // bounded window so recorded speech is still sent for transcription.
      const recordingLimit =
        callModeRecorder && !monitorStarted ? NO_AUDIO_MONITOR_CALL_MAX_MS : MAX_RECORDING_MS;
      recorderWatchdogRef.current = window.setTimeout(() => {
        if (recorderRef.current === recorder && recorder.state !== "inactive") {
          try {
            recorder.stop();
          } catch {
            // Recorder already stopped.
          }
        }
      }, recordingLimit);
    },
    [
      clearRecorderWatchdog,
      releaseWarmCapture,
      startCaptions,
      startSilenceMonitor,
      stopCaptions,
      stopSilenceMonitor,
      stopStreamTracks,
      transcribeBlob,
      updateStatus,
    ],
  );

  const startRecognition = useCallback(
    (Recognition: SpeechRecognitionConstructor, session: number) => {
      let recognition: SpeechRecognitionLike;
      try {
        recognition = new Recognition();
      } catch {
        void beginRecorder(session);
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
          void beginRecorder(session);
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
        void beginRecorder(session);
      }
    },
    [beginRecorder, clearRecognitionWatchdog, commitText, updateStatus],
  );

  const cancelCurrent = useCallback(() => {
    sessionRef.current += 1;
    stopSilenceMonitor();
    stopCaptions();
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
    discardSessionsRef.current.clear();
    stopStreamTracks();
    releaseWarmCapture();
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
    finalRef.current = "";
    interimRef.current = "";
    updateStatus("idle");
    if (mountedRef.current) setInterim("");
  }, [
    clearRecognitionWatchdog,
    clearRecorderWatchdog,
    releaseWarmCapture,
    stopCaptions,
    stopSilenceMonitor,
    stopStreamTracks,
    updateStatus,
  ]);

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
    // Prefer MediaRecorder + authenticated server transcription on every
    // browser that supports it. Browser SpeechRecognition rides alongside as
    // live captions only, so final transcripts stay consistent across desktop,
    // Android WebView and iOS and never depend on the Web Speech service.
    if (canUseRecorder()) {
      void beginRecorder(session, Recognition);
      return;
    }
    if (Recognition) {
      updateStatus("listening");
      startRecognition(Recognition, session);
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

  const wasWarmRef = useRef(warmCapture);
  useEffect(() => {
    if (disabled) {
      // Between call turns the composer is briefly disabled while the tutor
      // thinks, but a warm microphone and audio graph must survive that gap.
      if (warmCaptureRef.current && statusRef.current === "idle") return;
      cancelCurrent();
    }
  }, [cancelCurrent, disabled]);

  useEffect(() => {
    if (warmCapture) {
      wasWarmRef.current = true;
      return;
    }
    if (wasWarmRef.current) {
      wasWarmRef.current = false;
      cancelCurrent();
    }
  }, [cancelCurrent, warmCapture]);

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
