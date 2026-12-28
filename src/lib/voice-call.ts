/**
 * Small, dependency-free state constants and error policy for continuous
 * call-mode voice. Kept pure so the composer's reconnect behaviour is testable.
 */

export type VoiceCallPhase =
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "checkpoint"
  | "reconnecting";

export type VoiceCallState = "idle" | VoiceCallPhase;

/** Brief settle after the tutor stops speaking before arming the mic. */
export const VOICE_CALL_AUTO_LISTEN_DELAY_MS = 150;

/**
 * Trailing silence that ends a call microphone turn. Kept short like hosted
 * realtime agents so replies start quickly without clipping normal pauses.
 */
export const VOICE_CALL_ENDPOINT_SILENCE_MS = 600;

/** Backoff delays for transient recognition/transcription connection errors. */
export const VOICE_CALL_RECONNECT_DELAYS_MS = [1_200, 2_400] as const;

export type VoiceCallErrorAction = "none" | "fatal" | "reconnect" | "stop";

/**
 * Decide whether a voice error should end the call, recover automatically, or
 * just stop listening and leave the explanation to continue.
 */
export function classifyVoiceCallError(
  message: string | null | undefined,
): VoiceCallErrorAction {
  const text = (message ?? "").trim().toLowerCase();
  if (!text) return "none";
  if (
    /access is blocked|no working microphone|isn't supported|is not supported|not supported in this browser|type your message instead/.test(
      text,
    )
  ) {
    return "fatal";
  }
  if (
    /connection|network|unavailable right now|timed out|timeout|failed to fetch|load failed|transcription is unavailable|voice transcription needs/.test(
      text,
    )
  ) {
    return "reconnect";
  }
  return "stop";
}
