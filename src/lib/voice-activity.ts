/**
 * Voice-activity primitives shared by the recorder endpoint detector and the
 * call-mode barge-in monitor.
 */

/** Convert unsigned byte time-domain audio samples into a 0..1 RMS level. */
export function rmsFromByteTimeDomain(samples: Uint8Array | ArrayLike<number>): number {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = ((samples[index] ?? 128) - 128) / 128;
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples.length);
}

export interface VoiceActivityDetectorOptions {
  /** Minimum level that counts as speech regardless of room noise. */
  minRms?: number;
  /** Speech must exceed noiseFloor * multiplier to trigger. */
  noiseMultiplier?: number;
  /** Sustained speech duration required before triggering barge-in. */
  holdMs?: number;
  /** Longest gap between polls counted as one duration step. */
  maxStepMs?: number;
}

export interface VoiceActivityDetector {
  /** Feed a level sample; returns true once on sustained speech. */
  push: (rms: number, nowMs: number) => boolean;
  reset: () => void;
  readonly noiseFloor: number;
  readonly speechMs: number;
  readonly latched: boolean;
}

/**
 * A tiny adaptive gate. Background noise only raises the floor while below the
 * speech threshold, so the tutor's echo-cancelled voice or a fan is ignored,
 * while a student's sustained voice opens the gate and latches once.
 */
export function createVoiceActivityDetector(
  options: VoiceActivityDetectorOptions = {},
): VoiceActivityDetector {
  const minRms = Math.max(0.005, options.minRms ?? 0.055);
  const noiseMultiplier = Math.max(1.5, options.noiseMultiplier ?? 3.2);
  const holdMs = Math.max(30, options.holdMs ?? 150);
  const maxStepMs = Math.max(10, options.maxStepMs ?? 90);

  let noiseFloor = 0.014;
  let speechMs = 0;
  let lastAt: number | null = null;
  let latched = false;

  const detector: VoiceActivityDetector = {
    push(rms, nowMs) {
      if (latched) return false;
      const level = Number.isFinite(rms) ? Math.max(0, rms) : 0;
      const now = Number.isFinite(nowMs) ? nowMs : 0;
      const delta =
        lastAt == null ? 0 : Math.min(maxStepMs, Math.max(0, now - lastAt));
      lastAt = now;

      const threshold = Math.max(minRms, noiseFloor * noiseMultiplier);
      if (level < threshold) {
        // Anything under the gate is room tone/echo: learn quiet hiss fast,
        // and levels near the gate slowly so a soft syllable cannot train the
        // gate upward and hide the next real sentence.
        const adaptRate = level <= threshold * 0.5 ? 0.12 : 0.04;
        noiseFloor += (level - noiseFloor) * adaptRate;
        // Brief consonant gaps or clicks should not count as sustained speech.
        speechMs = Math.max(0, speechMs - (delta > 0 ? delta : 0) * 0.55);
        return false;
      }
      speechMs += delta > 0 ? delta : 45;
      if (speechMs >= holdMs) {
        latched = true;
        return true;
      }
      return false;
    },
    reset() {
      noiseFloor = 0.014;
      speechMs = 0;
      lastAt = null;
      latched = false;
    },
    get noiseFloor() {
      return noiseFloor;
    },
    get speechMs() {
      return speechMs;
    },
    get latched() {
      return latched;
    },
  };
  return detector;
}
