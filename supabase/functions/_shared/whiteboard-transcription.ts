/**
 * Server-side validation primitives for Whiteboard Tutor voice transcription.
 * Audio is only sent to Gemini inline; these helpers guard the public request
 * boundary before quota is charged and before any provider call is made.
 */

export const MAX_AUDIO_BYTES = 6 * 1024 * 1024;
export const MAX_TRANSCRIBE_BASE64_CHARS = 9_000_000;
export const MAX_TRANSCRIPT_CHARS = 2_000;
export const ALLOWED_AUDIO_MIME_BASES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/m4a",
  "audio/x-m4a",
  "audio/aac",
  "audio/flac",
]);

export function normalizeAllowedAudioMime(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 120) return null;
  const normalized = value.trim().toLowerCase().replace(/\s+/g, "");
  const parts = normalized.split(";").filter(Boolean);
  const base = parts.shift() ?? "";
  if (!ALLOWED_AUDIO_MIME_BASES.has(base)) return null;
  for (const parameter of parts) {
    if (!/^codecs=[a-z0-9._,-]+$/.test(parameter)) return null;
  }
  return base;
}

export function audioFileExtension(baseMime: string): string {
  switch (baseMime) {
    case "audio/webm": return "webm";
    case "audio/ogg": return "ogg";
    case "audio/mp4":
    case "audio/m4a":
    case "audio/x-m4a": return "m4a";
    case "audio/mpeg":
    case "audio/mp3": return "mp3";
    case "audio/wav":
    case "audio/x-wav": return "wav";
    case "audio/aac": return "aac";
    case "audio/flac": return "flac";
    default: return "webm";
  }
}

export function decodedBase64ByteLength(value: string): number | null {
  if (value.length === 0 || value.length > MAX_TRANSCRIBE_BASE64_CHARS) return null;
  if (value.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    return atob(value).length;
  } catch {
    return null;
  }
}

export function cleanTranscript(raw: string): string {
  return raw
    .replace(/```[a-zA-Z0-9_-]*\s*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TRANSCRIPT_CHARS);
}

export function cleanLanguageHint(value: unknown): string {
  if (typeof value !== "string") return "en";
  const trimmed = value.trim();
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(trimmed)) return "en";
  return trimmed.slice(0, 20);
}
