/**
 * Browser speech-input primitives with a graceful server-recording fallback.
 *
 * Pure helpers live here so the hook can be tested without a real microphone.
 * The preferred path is the browser's streaming SpeechRecognition. When that
 * API is missing or fails with a service/network error, the hook records a
 * bounded audio clip and sends it to the authenticated chat-proxy transcription
 * action instead.
 */

export interface SpeechRecognitionAlternativeLike {
  0?: { transcript?: string };
  transcript?: string;
}

export interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length?: number;
  0?: { transcript?: string };
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results?: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

/** Read the live and tentative transcript from a recognition event. */
export function collectSpeechResult(event: SpeechRecognitionEventLike): {
  finalText: string;
  interimText: string;
} {
  const results = event.results;
  if (!results || typeof results.length !== "number") {
    return { finalText: "", interimText: "" };
  }
  const finalParts: string[] = [];
  const interimParts: string[] = [];
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    if (!result) continue;
    const raw = result[0]?.transcript ?? "";
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (result.isFinal) finalParts.push(text);
    else interimParts.push(text);
  }
  return {
    finalText: finalParts.join(" ").trim(),
    interimText: interimParts.join(" ").trim(),
  };
}

export type SpeechRecognitionFailure =
  | { kind: "ignore"; message: null }
  | { kind: "permission"; message: string }
  | { kind: "fallback"; message: string }
  | { kind: "fatal"; message: string };

const PERMISSION_MESSAGE =
  "Microphone access is blocked. Allow microphone permission in your browser settings, then try again.";
const NO_MIC_MESSAGE =
  "No working microphone was found. Connect one or check your browser's microphone setting, then try again.";

/**
 * Decide what a Web Speech error means. `fallback` means the browser's speech
 * service is unavailable here but the microphone may still record a clip.
 */
export function classifySpeechError(code: string | undefined): SpeechRecognitionFailure {
  const normalized = (code ?? "").trim().toLowerCase();
  if (normalized === "aborted" || normalized === "no-speech") {
    return { kind: "ignore", message: null };
  }
  if (normalized === "not-allowed") {
    return { kind: "permission", message: PERMISSION_MESSAGE };
  }
  if (
    normalized === "network" ||
    normalized === "service-not-allowed" ||
    normalized === "service-unavailable" ||
    normalized === "language-not-supported" ||
    normalized === "audio-capture" ||
    normalized === "bad-grammar" ||
    normalized === "phrases-not-supported"
  ) {
    return {
      kind: "fallback",
      message: "Browser speech is unavailable here — switching to recorded voice input.",
    };
  }
  return {
    kind: "fallback",
    message: "Browser speech didn't respond — switching to recorded voice input.",
  };
}

/** Human-readable message for a failed MediaRecorder / microphone attempt. */
export function recorderErrorMessage(error: unknown): string {
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return PERMISSION_MESSAGE;
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return NO_MIC_MESSAGE;
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return "Your microphone is busy or unavailable. Close any other recording app and try again.";
  }
  return "Voice input couldn't start recording. Check your microphone and try again.";
}

/** Pick a MediaRecorder MIME type the current browser can encode. */
export function preferredRecordingMimeType(
  isTypeSupported?: ((mimeType: string) => boolean) | null,
): string {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
    "audio/mpeg",
  ];
  if (typeof isTypeSupported !== "function") return "audio/webm";
  for (const candidate of candidates) {
    try {
      if (isTypeSupported(candidate)) return candidate;
    } catch {
      // Ignore unsupported MIME checks and try the next candidate.
    }
  }
  return "";
}

/** Strip codec parameters before sending inline audio to the model. */
export function baseAudioMimeType(mimeType: string): string {
  const base = (mimeType || "").split(";")[0].trim().toLowerCase();
  return base || "audio/webm";
}

/** SpeechRecognition locale for the lesson language setting. */
export function speechLocaleForLanguage(language?: string | null): string {
  switch ((language ?? "en").toLowerCase()) {
    case "yo":
      return "yo-NG";
    case "ig":
      return "ig-NG";
    case "ha":
      return "ha-NG";
    case "fr":
      return "fr-FR";
    case "ar":
      return "ar-SA";
    default:
      return "en-NG";
  }
}

export function speechRecognitionConstructor(
  scope: Window | undefined = typeof window === "undefined" ? undefined : window,
): SpeechRecognitionConstructor | null {
  if (!scope) return null;
  const candidate = scope as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null;
}

export function canUseRecorder(
  scope: Window | undefined = typeof window === "undefined" ? undefined : window,
): boolean {
  const recorder = (scope as unknown as { MediaRecorder?: unknown } | undefined)?.MediaRecorder;
  if (!scope || typeof recorder === "undefined") return false;
  if (typeof navigator === "undefined") return false;
  const media = navigator.mediaDevices as MediaDevices | undefined;
  return typeof media?.getUserMedia === "function";
}

export function hasSpeechSupport(
  scope: Window | undefined = typeof window === "undefined" ? undefined : window,
): boolean {
  return Boolean(speechRecognitionConstructor(scope) || canUseRecorder(scope));
}

/** Trim and collapse model transcript noise to a single short utterance. */
export function cleanTranscriptText(raw: unknown, maxLength = 2000): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function cleanVoiceErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.replace(/\s+/g, " ").trim();
    if (message && message.length <= 220 && !/failed to fetch|networkerror|load failed/i.test(message)) {
      return message;
    }
  }
  return "I couldn't transcribe that recording. Check your connection and try again.";
}
