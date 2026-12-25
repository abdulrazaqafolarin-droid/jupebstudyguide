/**
 * Playback-anchored lip-sync bridge between generated TTS audio and the 3D rig.
 *
 * The page decodes each narration blob once while it is cached/pre-buffered.
 * When that blob is played by an HTMLAudioElement, the renderer reads the
 * envelope at `audio.currentTime`; paused/interrupted audio therefore closes
 * the mouth immediately, without any independent speech timer.
 */

import {
  REST_AVATAR_SPEECH_FRAME,
  extractSpeechEnvelope,
  sampleSpeechEnvelope,
  type AvatarSpeechFrame,
  type SpeechEnvelope,
} from "@/lib/avatar-speech";

interface ActiveSpeechPlayback {
  audio: HTMLAudioElement;
  envelope: SpeechEnvelope | null;
}

type AudioContextLike = AudioContext;

interface DecodeContextLike {
  decodeAudioData: (
    audioData: ArrayBuffer,
    successCallback?: (decodedData: AudioBuffer) => void,
    errorCallback?: (error: DOMException | Error) => void,
  ) => Promise<AudioBuffer> | void;
  close?: () => Promise<void> | void;
}

let activePlayback: ActiveSpeechPlayback | null = null;
const envelopeByBlob = new WeakMap<Blob, Promise<SpeechEnvelope | null>>();

function isSpeechEnvelope(value: Blob | SpeechEnvelope): value is SpeechEnvelope {
  return (
    typeof value === "object" &&
    value !== null &&
    "frames" in value &&
    "frameRate" in value &&
    "frameCount" in value
  );
}

async function readBlobBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("Audio could not be read."));
    reader.readAsArrayBuffer(blob);
  });
}

function decodeWithContext(
  context: DecodeContextLike,
  data: ArrayBuffer,
): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const succeed = (buffer: AudioBuffer) => {
      if (settled) return;
      settled = true;
      resolve(buffer);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error("Audio decoding failed."));
    };
    try {
      const result = context.decodeAudioData(data, succeed, fail);
      if (result && typeof result.then === "function") {
        void result.then(succeed).catch(fail);
      }
    } catch (error) {
      fail(error);
    }
  });
}

function createDecodeContext(): DecodeContextLike | null {
  if (typeof window === "undefined") return null;
  const scope = window as typeof window & {
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Offline =
    typeof OfflineAudioContext !== "undefined"
      ? OfflineAudioContext
      : scope.webkitOfflineAudioContext;
  if (Offline) {
    try {
      return new Offline(1, 1, 44_100) as unknown as DecodeContextLike;
    } catch {
      // Fall through to an AudioContext decoder.
    }
  }
  const Online = window.AudioContext ?? scope.webkitAudioContext;
  if (!Online) return null;
  try {
    return new Online() as AudioContextLike as unknown as DecodeContextLike;
  } catch {
    return null;
  }
}

/** Decode a TTS audio blob into a real waveform envelope. */
export async function decodeSpeechBlob(blob: Blob): Promise<SpeechEnvelope | null> {
  if (!blob || blob.size === 0) return null;
  let context: DecodeContextLike | null = null;
  try {
    context = createDecodeContext();
    if (!context) return null;
    const data = await readBlobBuffer(blob);
    const decoded = await decodeWithContext(context, data);
    if (!decoded || decoded.length <= 0) return null;
    const samples = decoded.getChannelData(0);
    return extractSpeechEnvelope(samples, decoded.sampleRate);
  } catch {
    return null;
  } finally {
    try {
      const closing = context?.close?.();
      if (closing && typeof closing.catch === "function") void closing.catch(() => undefined);
    } catch {
      // Already closed or unsupported.
    }
  }
}

/**
 * Decode and cache the envelope for a blob. Called as soon as narration is
 * cached/prefetched so the first audible frame already has lip-sync data.
 */
export function prepareSpeechEnvelope(blob: Blob): Promise<SpeechEnvelope | null> {
  const existing = envelopeByBlob.get(blob);
  if (existing) return existing;
  const pending = decodeSpeechBlob(blob).catch(() => null);
  envelopeByBlob.set(blob, pending);
  return pending;
}

/**
 * Start tracking one audio element. Passing a SpeechEnvelope directly is a
 * test seam; production callers pass the cached narration blob.
 */
export function attachSpeechPlayback(
  audio: HTMLAudioElement,
  source?: Blob | SpeechEnvelope | null,
): void {
  const entry: ActiveSpeechPlayback = { audio, envelope: null };
  activePlayback = entry;
  if (!source) return;
  if (isSpeechEnvelope(source)) {
    entry.envelope = source;
    return;
  }
  if (typeof Blob !== "undefined" && source instanceof Blob) {
    void prepareSpeechEnvelope(source).then((envelope) => {
      if (envelope && activePlayback === entry) entry.envelope = envelope;
    });
  }
}

/** Stop tracking an element. Fails safe if another beat already replaced it. */
export function detachSpeechPlayback(audio?: HTMLAudioElement | null): void {
  if (!audio || activePlayback?.audio === audio) {
    activePlayback = null;
  }
}

/**
 * The current lip-sync frame read from live playback. Paused, muted, ended,
 * detached or not-yet-decoded audio always yields a closed, resting mouth.
 */
export function readSpeechPlaybackFrame(): AvatarSpeechFrame {
  const entry = activePlayback;
  if (!entry) return { ...REST_AVATAR_SPEECH_FRAME };
  const { audio, envelope } = entry;
  if (!envelope) return { ...REST_AVATAR_SPEECH_FRAME };
  if (audio.paused || audio.ended || audio.muted || audio.volume === 0) {
    return { ...REST_AVATAR_SPEECH_FRAME };
  }
  return sampleSpeechEnvelope(envelope, audio.currentTime);
}

/** Test hook: forget any attached element without touching real playback. */
export function resetSpeechPlaybackSync(): void {
  activePlayback = null;
}
