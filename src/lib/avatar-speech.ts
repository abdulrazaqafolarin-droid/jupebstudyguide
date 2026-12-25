/**
 * Audio-driven avatar speech features.
 *
 * The tutor's generated voice arrives as an audio blob without phoneme labels.
 * We decode the real waveform into a compact 50 fps envelope (loudness plus
 * low/mid/high energy shares) and sample that envelope at the audio element's
 * actual playback time. No timer or random oscillator drives the mouth.
 */

export type AvatarViseme = "rest" | "open" | "wide" | "round";

export interface AvatarSpeechFrame {
  /** True when real, non-silent speech energy is present at this instant. */
  active: boolean;
  /** Normalised RMS level (0..1) of the actual audio. */
  energy: number;
  /** How far the mouth/jaw should open (0..1). */
  openness: number;
  /** Mouth corner width: low for rounded vowels, high for wide vowels. */
  width: number;
  /** Roundedness hint (0..1), high for "O/U" style shapes. */
  roundness: number;
  viseme: AvatarViseme;
}

export const REST_AVATAR_SPEECH_FRAME: Readonly<AvatarSpeechFrame> = Object.freeze({
  active: false,
  energy: 0,
  openness: 0,
  width: 0.5,
  roundness: 0,
  viseme: "rest",
});

/** Values stored per envelope frame: [energy, lowShare, midShare, highShare]. */
export const SPEECH_ENVELOPE_VALUES = 4;
const DEFAULT_FRAME_RATE = 50;
const MAX_ANALYSIS_SECONDS = 90;
const SILENCE_GATE_RATIO = 0.035;
const ACTIVE_THRESHOLD = 0.045;

export interface SpeechEnvelope {
  frames: Float32Array;
  frameRate: number;
  frameCount: number;
}

const EMPTY_ENVELOPE: SpeechEnvelope = {
  frames: new Float32Array(0),
  frameRate: DEFAULT_FRAME_RATE,
  frameCount: 0,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Extract a normalised speech envelope from mono PCM samples.
 *
 * Three one-pole band splits separate a low band (neck/throat energy), a mid
 * formant band (open vowels) and a high band (sibilants/wide vowels). Peaks
 * are normalised across the clip so quiet recordings still lip-sync, while a
 * small gate keeps room hiss closed.
 */
export function extractSpeechEnvelope(
  samples: Float32Array,
  sampleRate: number,
  frameRate = DEFAULT_FRAME_RATE,
): SpeechEnvelope {
  if (
    !samples ||
    samples.length === 0 ||
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0 ||
    !Number.isFinite(frameRate) ||
    frameRate <= 0
  ) {
    return EMPTY_ENVELOPE;
  }
  const safeFrameRate = Math.min(120, Math.max(20, frameRate));
  const frameSize = Math.max(32, Math.round(sampleRate / safeFrameRate));
  const availableFrames = Math.floor(samples.length / frameSize);
  const frameCount = Math.min(
    availableFrames,
    Math.ceil(MAX_ANALYSIS_SECONDS * safeFrameRate),
  );
  if (frameCount <= 0) return EMPTY_ENVELOPE;

  const raw = new Float32Array(frameCount * SPEECH_ENVELOPE_VALUES);
  const lowAlpha = 1 - Math.exp((-2 * Math.PI * 420) / sampleRate);
  const midLpAlpha = 1 - Math.exp((-2 * Math.PI * 1800) / sampleRate);
  let lowState = 0;
  let midLpState = 0;

  let peakRms = 0;

  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * frameSize;
    const end = start + frameSize;
    let totalSq = 0;
    let lowSq = 0;
    let midSq = 0;
    let highSq = 0;
    for (let index = start; index < end; index += 1) {
      const sample = samples[index] ?? 0;
      lowState += lowAlpha * (sample - lowState);
      midLpState += midLpAlpha * (sample - midLpState);
      const mid = midLpState - lowState;
      const high = sample - midLpState;
      totalSq += sample * sample;
      lowSq += lowState * lowState;
      midSq += mid * mid;
      highSq += high * high;
    }
    const inverse = 1 / frameSize;
    const rms = Math.sqrt(totalSq * inverse);
    const low = Math.sqrt(lowSq * inverse);
    const mid = Math.sqrt(midSq * inverse);
    const high = Math.sqrt(highSq * inverse);
    const offset = frame * SPEECH_ENVELOPE_VALUES;
    raw[offset] = rms;
    raw[offset + 1] = low;
    raw[offset + 2] = mid;
    raw[offset + 3] = high;
    if (rms > peakRms) peakRms = rms;
  }

  if (peakRms < 1e-4) return EMPTY_ENVELOPE;

  // All bands share the clip's total level scale so the low/mid/high shares
  // reflect true spectral balance instead of three independently normalised
  // curves (which would make any faint noise look like equal energy).
  const normalise = (value: number, peak: number): number => {
    const gate = peak * SILENCE_GATE_RATIO;
    if (value <= gate || peak <= gate) return 0;
    return clamp01((value - gate) / (peak - gate));
  };

  const frames = new Float32Array(frameCount * SPEECH_ENVELOPE_VALUES);
  let previousEnergy = 0;
  let previousLow = 1 / 3;
  let previousMid = 1 / 3;
  let previousHigh = 1 / 3;

  for (let frame = 0; frame < frameCount; frame += 1) {
    const offset = frame * SPEECH_ENVELOPE_VALUES;
    const rawEnergy = normalise(raw[offset], peakRms);
    const low = normalise(raw[offset + 1], peakRms);
    const mid = normalise(raw[offset + 2], peakRms);
    const high = normalise(raw[offset + 3], peakRms);
    const sum = low + mid + high;
    const lowShare = sum > 0.001 ? low / sum : 1 / 3;
    const midShare = sum > 0.001 ? mid / sum : 1 / 3;
    const highShare = sum > 0.001 ? high / sum : 1 / 3;

    // Speech attacks should open the mouth quickly; releases can be softer.
    // A truly silent frame (after the tiny gate) snaps to zero so the mouth
    // closes right as the waveform does instead of trailing a fake tail.
    const energyBlend = rawEnergy > previousEnergy ? 0.72 : 0.36;
    const energy =
      rawEnergy <= 0.014
        ? 0
        : previousEnergy + (rawEnergy - previousEnergy) * energyBlend;
    const shareBlend = 0.5;
    const smoothedLow = previousLow + (lowShare - previousLow) * shareBlend;
    const smoothedMid = previousMid + (midShare - previousMid) * shareBlend;
    const smoothedHigh = previousHigh + (highShare - previousHigh) * shareBlend;

    previousEnergy = energy < 0.012 ? 0 : energy;
    previousLow = smoothedLow;
    previousMid = smoothedMid;
    previousHigh = smoothedHigh;
    frames[offset] = previousEnergy;
    frames[offset + 1] = smoothedLow;
    frames[offset + 2] = smoothedMid;
    frames[offset + 3] = smoothedHigh;
  }

  return { frames, frameRate: safeFrameRate, frameCount };
}

/**
 * Sample an envelope at an exact media playback timestamp (seconds). Linear
 * interpolation between 20 ms frames avoids stepping while the player's
 * `audio.currentTime` advances.
 */
export function sampleSpeechEnvelope(
  envelope: SpeechEnvelope | null | undefined,
  timeSeconds: number,
): AvatarSpeechFrame {
  if (!envelope || envelope.frameCount <= 0) return { ...REST_AVATAR_SPEECH_FRAME };
  if (!Number.isFinite(timeSeconds) || timeSeconds < 0) {
    return { ...REST_AVATAR_SPEECH_FRAME };
  }
  const position = timeSeconds * envelope.frameRate;
  const index = Math.floor(position);
  if (index < 0 || index >= envelope.frameCount) {
    return { ...REST_AVATAR_SPEECH_FRAME };
  }
  const next = Math.min(envelope.frameCount - 1, index + 1);
  const fraction = Math.min(1, Math.max(0, position - index));
  const at = (slot: number, valueIndex: number): number =>
    envelope.frames[slot * SPEECH_ENVELOPE_VALUES + valueIndex] ?? 0;
  const mix = (valueIndex: number): number =>
    at(index, valueIndex) +
    (at(next, valueIndex) - at(index, valueIndex)) * fraction;

  const energy = clamp01(mix(0));
  if (energy < ACTIVE_THRESHOLD) {
    return { ...REST_AVATAR_SPEECH_FRAME };
  }
  const low = clamp01(mix(1));
  const mid = clamp01(mix(2));
  const high = clamp01(mix(3));

  let viseme: AvatarViseme;
  let openness: number;
  let width: number;
  let roundness: number;

  if (high >= 0.3) {
    // Sibilants and front/wide vowels: lips spread, jaw opens only a little.
    viseme = "wide";
    openness = energy * 0.48;
    width = clamp01(0.14 + high * 1.15);
    roundness = 0.08;
  } else if (low >= 0.5) {
    // Back/rounded vowels: lips narrow and round, jaw opens moderately.
    viseme = "round";
    openness = energy * 0.7;
    width = clamp01(0.12 + high * 0.45);
    roundness = clamp01(low * 1.2);
  } else {
    // Open vowels: strongest jaw movement, medium width.
    viseme = "open";
    openness = energy * (0.82 + mid * 0.18);
    width = clamp01(0.34 + high * 0.62 - low * 0.12);
    roundness = clamp01(low);
  }

  return {
    active: true,
    energy,
    openness: clamp01(openness),
    width,
    roundness,
    viseme,
  };
}
