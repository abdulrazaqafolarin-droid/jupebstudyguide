import { useEffect, useRef } from "react";
import {
  createVoiceActivityDetector,
  rmsFromByteTimeDomain,
} from "@/lib/voice-activity";

interface UseVoiceBargeInOptions {
  /**
   * True while the tutor is producing speech AND the call is waiting for the
   * student's microphone. The hook owns its short-lived mic stream only during
   * this window and tears it down on detection or cleanup.
   */
  enabled: boolean;
  onBargeIn: () => void;
  pollMs?: number;
}

const DEFAULT_POLL_MS = 45;

/**
 * Echo-cancelled local voice activity monitor used for call-mode barge-in.
 *
 * While the tutor speaks, browser SpeechRecognition is deliberately idle (so
 * the TTS voice can never be transcribed as if it were the student). This
 * monitor listens on a separate echo-cancelled stream; sustained speech
 * immediately stops the stream and tells the composer to interrupt playback
 * and begin the normal recognition path. Unsupported browsers silently keep
 * the manual interrupt button instead of breaking audio playback.
 */
export function useVoiceBargeIn({
  enabled,
  onBargeIn,
  pollMs = DEFAULT_POLL_MS,
}: UseVoiceBargeInOptions): void {
  const callbackRef = useRef(onBargeIn);
  callbackRef.current = onBargeIn;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
    if (!media || typeof media.getUserMedia !== "function") return;

    let disposed = false;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let silentGain: GainNode | null = null;
    let timer: number | null = null;

    const cleanup = () => {
      if (timer != null) {
        window.clearInterval(timer);
        timer = null;
      }
      try {
        analyser?.disconnect();
      } catch {
        // Already disconnected.
      }
      try {
        source?.disconnect();
      } catch {
        // Already disconnected.
      }
      try {
        silentGain?.disconnect();
      } catch {
        // Already disconnected.
      }
      if (stream) {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Already stopped.
          }
        });
        stream = null;
      }
      if (context) {
        try {
          void context.close().catch(() => undefined);
        } catch {
          // Already closed.
        }
        context = null;
      }
      analyser = null;
      source = null;
      silentGain = null;
    };

    const start = async () => {
      try {
        stream = await media.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch {
        // Barge-in monitoring is an enhancement; tapping the mic still works.
        return;
      }
      if (disposed) {
        cleanup();
        return;
      }
      const AudioCtor =
        window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtor) {
        cleanup();
        return;
      }
      try {
        context = new AudioCtor();
        source = context.createMediaStreamSource(stream);
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0;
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
        return;
      }
      if (disposed) {
        cleanup();
        return;
      }

      const samples = new Uint8Array(analyser.fftSize);
      const detector = createVoiceActivityDetector();
      timer = window.setInterval(() => {
        if (disposed || !analyser) {
          cleanup();
          return;
        }
        analyser.getByteTimeDomainData(samples);
        const rms = rmsFromByteTimeDomain(samples);
        if (!detector.push(rms, performance.now())) return;
        cleanup();
        if (!disposed) callbackRef.current();
      }, Math.max(20, pollMs));
    };

    void start();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [enabled, pollMs]);
}
