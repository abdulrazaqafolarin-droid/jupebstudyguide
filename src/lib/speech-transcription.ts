import { supabase } from "@/integrations/supabase/client";
import type { ExamProgramId } from "@/lib/exam-program";
import { cleanTranscriptText } from "@/lib/speech-input";

const MAX_AUDIO_BYTES = 6 * 1024 * 1024;
const MAX_AUDIO_BASE64_CHARS = 9_000_000;

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer =
    typeof blob.arrayBuffer === "function"
      ? await blob.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error ?? new Error("Audio could not be read."));
          reader.readAsArrayBuffer(blob);
        });
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function errorMessageFromBody(raw: string, status: number): string {
  let message = "";
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown };
    const candidate = parsed.error ?? parsed.message;
    if (typeof candidate === "string") message = candidate.trim();
  } catch {
    message = raw.trim();
  }
  if (status === 401 || status === 403) return "Sign in again to use voice input.";
  if (status === 413 || /too large|too long|size/i.test(message)) {
    return "That recording was too long. Keep voice answers under one minute and try again.";
  }
  if (status === 422) {
    return "I couldn't make out any words in that recording. Tap the microphone and try again.";
  }
  if (status === 429) return message || "Voice input limit reached. Please wait a moment and try again.";
  if (status === 400 && /audio|format|recording/i.test(message)) {
    return "That audio format couldn't be used. Please try recording again.";
  }
  if (status >= 500) return "Voice transcription is unavailable right now. Please try again.";
  return "I couldn't transcribe that recording. Check your connection and try again.";
}

export interface TranscribeAudioOptions {
  examProgramId?: ExamProgramId;
  language?: string;
  signal?: AbortSignal;
}

/**
 * Low-level authenticated transcription request. Sends base64 audio to
 * chat-proxy's `transcribe` action, where it is routed only to a provider
 * that supports inline audio (Gemini) — never to a text-only fallback.
 */
export async function transcribeAudio(
  audioBase64: string,
  mimeType: string,
  options: TranscribeAudioOptions = {},
): Promise<string> {
  if (!audioBase64) throw new Error("No audio was recorded. Tap the microphone and speak, then tap again to finish.");
  if (audioBase64.length > MAX_AUDIO_BASE64_CHARS) {
    throw new Error("That recording was too long. Keep voice answers under one minute and try again.");
  }
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sign in again to use voice input.");
  const url = `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/chat-proxy`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        action: "transcribe",
        audioBase64,
        mimeType,
        examProgramId: options.examProgramId ?? "jupeb",
        language: options.language || undefined,
      }),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new Error("Voice transcription needs a connection. Check your network and try again.");
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(errorMessageFromBody(body, response.status));
  }
  const payload = (await response.json().catch(() => null)) as { text?: unknown } | null;
  const text = cleanTranscriptText(payload?.text);
  if (!text) throw new Error("I couldn't make out any words in that recording. Tap the microphone and try again.");
  return text;
}

/**
 * Convert a recorded audio clip into base64 and send it for authenticated
 * server-side transcription. This is the MediaRecorder fallback path.
 */
export async function transcribeSpeechAudio(
  audio: Blob,
  mimeType: string,
  options: TranscribeAudioOptions = {},
): Promise<string> {
  if (!audio.size) throw new Error("No audio was recorded. Tap the microphone and speak, then tap again to finish.");
  if (audio.size > MAX_AUDIO_BYTES) {
    throw new Error("That recording was too long. Keep voice answers under one minute and try again.");
  }
  const base64 = await blobToBase64(audio);
  return transcribeAudio(base64, mimeType, options);
}
