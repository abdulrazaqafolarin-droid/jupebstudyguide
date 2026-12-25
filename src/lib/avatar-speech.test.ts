import { describe, expect, it } from "vitest";
import {
  REST_AVATAR_SPEECH_FRAME,
  extractSpeechEnvelope,
  sampleSpeechEnvelope,
  type SpeechEnvelope,
} from "./avatar-speech";

const SAMPLE_RATE = 8_000;

function sine(frequency: number, amplitude: number, seconds: number): Float32Array {
  const length = Math.round(SAMPLE_RATE * seconds);
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    samples[index] = Math.sin((2 * Math.PI * frequency * index) / SAMPLE_RATE) * amplitude;
  }
  return samples;
}

function silence(seconds: number): Float32Array {
  return new Float32Array(Math.round(SAMPLE_RATE * seconds));
}

function join(...parts: Float32Array[]): Float32Array {
  const joined = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

function frameAt(samples: Float32Array) {
  return sampleSpeechEnvelope(extractSpeechEnvelope(samples, SAMPLE_RATE), 0.22);
}

describe("avatar speech envelope", () => {
  it("follows actual waveform activity and closes during silence", () => {
    const envelope = extractSpeechEnvelope(
      join(silence(0.1), sine(600, 0.7, 0.3), silence(0.1)),
      SAMPLE_RATE,
    );

    expect(envelope.frameCount).toBeGreaterThan(15);
    expect(sampleSpeechEnvelope(envelope, 0.02).active).toBe(false);
    expect(sampleSpeechEnvelope(envelope, 0.01)).toEqual(REST_AVATAR_SPEECH_FRAME);

    const voiced = sampleSpeechEnvelope(envelope, 0.25);
    expect(voiced.active).toBe(true);
    expect(voiced.energy).toBeGreaterThan(0.25);
    expect(voiced.openness).toBeGreaterThan(0.15);

    expect(sampleSpeechEnvelope(envelope, 0.47).active).toBe(false);
    expect(sampleSpeechEnvelope(envelope, 5)).toEqual(REST_AVATAR_SPEECH_FRAME);
  });

  it("shapes rounded vowels narrow and sibilant/wide vowels wider", () => {
    // Low-frequency energy dominates the low band -> rounded, narrow mouth.
    const round = frameAt(join(silence(0.05), sine(180, 0.75, 0.4), silence(0.05)));
    expect(round.active).toBe(true);
    expect(round.viseme).toBe("round");
    expect(round.roundness).toBeGreaterThan(0.45);
    expect(round.width).toBeLessThan(0.35);

    // High-frequency energy dominates the high band -> wide mouth opening.
    const wide = frameAt(join(silence(0.05), sine(3_200, 0.75, 0.4), silence(0.05)));
    expect(wide.active).toBe(true);
    expect(wide.viseme).toBe("wide");
    expect(wide.width).toBeGreaterThan(round.width + 0.3);
    // Sibilant shapes open less than a voiced open vowel at equal loudness.
    expect(wide.openness).toBeLessThan(round.openness);
  });

  it("interpolates between frames instead of stepping at frame boundaries", () => {
    const envelope: SpeechEnvelope = {
      frameRate: 50,
      frameCount: 3,
      frames: new Float32Array([
        0, 1 / 3, 1 / 3, 1 / 3,
        0.2, 0.1, 0.4, 0.5,
        0.9, 0.1, 0.2, 0.7,
      ]),
    };
    const atStart = sampleSpeechEnvelope(envelope, 0.025);
    const middle = sampleSpeechEnvelope(envelope, 0.03);
    const atEnd = sampleSpeechEnvelope(envelope, 0.038);

    expect(atStart.active).toBe(true);
    expect(middle.energy).toBeGreaterThan(atStart.energy);
    expect(middle.energy).toBeLessThan(atEnd.energy);
    expect(atEnd.viseme).toBe("wide");
  });

  it("returns an empty envelope for silence or invalid input", () => {
    expect(extractSpeechEnvelope(silence(0.2), SAMPLE_RATE).frameCount).toBe(0);
    expect(extractSpeechEnvelope(new Float32Array(), SAMPLE_RATE).frameCount).toBe(0);
    expect(extractSpeechEnvelope(sine(400, 0.5, 0.2), 0).frameCount).toBe(0);
    expect(sampleSpeechEnvelope(null, 0.1)).toEqual(REST_AVATAR_SPEECH_FRAME);
    expect(sampleSpeechEnvelope(undefined, Number.NaN)).toEqual(REST_AVATAR_SPEECH_FRAME);
  });
});
