/**
 * Fish Audio text-to-speech.
 *
 * Keys live in the encrypted admin vault; this module never logs them and is
 * only ever called from a trusted Edge Function. The default voice is a Fish
 * voice-library model, and FISH_REFERENCE_ID can swap it without a rebuild.
 */

export const FISH_TTS_URL = "https://api.fish.audio/v1/tts";
export const FISH_DEFAULT_MODEL = "s3-pro-free";
export const FISH_DEFAULT_REFERENCE_ID = "933563129e564b19a115bedd57b7406a";

export type FishLatencyMode = "low" | "balanced" | "normal";

export interface FishSpeechOptions {
  model?: string;
  /** Pass null to let Fish use its account default voice. */
  referenceId?: string | null;
  /** Lower latency favors time-to-first-audio for live voice calls. */
  latency?: FishLatencyMode;
  signal?: AbortSignal;
}

export interface FishSpeechResult {
  audio: ArrayBuffer;
  contentType: string;
  model: string;
  referenceId: string | null;
}

export interface FishValidation {
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  error?: string;
}

/** A Fish request failure that is safe to show an administrator. */
export class FishAudioError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    const clean = detail.replace(/\s+/g, " ").trim().slice(0, 300);
    super(clean || `Fish Audio request failed (${status})`);
    this.name = "FishAudioError";
    this.status = status;
    this.detail = clean;
  }
}

function resolveModel(explicit?: string): string {
  return explicit || Deno.env.get("FISH_MODEL") || FISH_DEFAULT_MODEL;
}

function resolveReferenceId(explicit?: string | null): string | null {
  if (explicit === null) return null;
  return explicit || Deno.env.get("FISH_REFERENCE_ID") ||
    FISH_DEFAULT_REFERENCE_ID;
}

/**
 * Synthesize one block of speech. Fish returns an audio stream; callers should
 * cap the text length before calling so a malformed lesson cannot create a
 * multi-minute, multi-megabyte response.
 */
export async function synthesizeFishSpeech(
  apiKey: string,
  text: string,
  opts: FishSpeechOptions = {},
): Promise<FishSpeechResult> {
  const cleanText = text.replace(/\s+/g, " ").trim();
  if (!cleanText) throw new FishAudioError(400, "Text is empty.");
  if (!apiKey) throw new FishAudioError(401, "A Fish Audio key is required.");

  const model = resolveModel(opts.model);
  const referenceId = resolveReferenceId(opts.referenceId);
  const body: Record<string, unknown> = {
    text: cleanText,
    format: "mp3",
    latency: opts.latency ?? "balanced",
  };
  if (referenceId) body.reference_id = referenceId;

  let response: Response;
  try {
    response = await fetch(FISH_TTS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        model,
      },
      body: JSON.stringify(body),
      signal: opts.signal ?? AbortSignal.timeout(30_000),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new FishAudioError(0, `Could not reach Fish Audio: ${detail}`);
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new FishAudioError(response.status, detail);
  }

  const contentType = response.headers.get("content-type") || "audio/mpeg";
  if (contentType.includes("application/json")) {
    const detail = await response.text().catch(() => "");
    throw new FishAudioError(
      502,
      detail || "Fish Audio returned JSON instead of audio.",
    );
  }

  const audio = await response.arrayBuffer();
  if (!audio.byteLength) {
    throw new FishAudioError(502, "Fish Audio returned an empty audio file.");
  }

  return { audio, contentType, model, referenceId };
}

/**
 * Admin "Test" action. Synthesizes a very short sample with Fish's default
 * voice so the result proves the key and model work even when a second key
 * cannot access the account's custom teaching voice.
 */
export async function validateFishKey(
  apiKey: string,
  opts: FishSpeechOptions = {},
): Promise<FishValidation> {
  const started = performance.now();
  const model = resolveModel(opts.model);

  try {
    await synthesizeFishSpeech(apiKey, "Hi, I am ready to teach.", {
      ...opts,
      model,
      referenceId: null,
      signal: opts.signal ?? AbortSignal.timeout(20_000),
    });
    return {
      ok: true,
      provider: "Fish Audio",
      model,
      latencyMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    const message = error instanceof FishAudioError
      ? `[${error.status || "network"}] ${error.detail || error.message}`
      : error instanceof Error
      ? error.message
      : String(error);
    return {
      ok: false,
      provider: "Fish Audio",
      model,
      latencyMs: Math.round(performance.now() - started),
      error: message.slice(0, 400),
    };
  }
}
