import { describe, expect, it } from "vitest";
import { createVoiceActivityDetector, rmsFromByteTimeDomain } from "./voice-activity";
import { classifyVoiceCallError } from "./voice-call";

describe("voice activity detector", () => {
  it("measures RMS from byte time-domain samples", () => {
    expect(rmsFromByteTimeDomain([128, 128, 128])).toBe(0);
    expect(rmsFromByteTimeDomain([255, 0, 255, 1])).toBeCloseTo(0.994, 2);
    expect(rmsFromByteTimeDomain([])).toBe(0);
  });

  it("latches only after sustained speech above the gate", () => {
    const detector = createVoiceActivityDetector({ holdMs: 150 });
    expect(detector.push(0.001, 0)).toBe(false); // ambient sample
    expect(detector.push(0.2, 45)).toBe(false);
    expect(detector.push(0.2, 90)).toBe(false);
    expect(detector.push(0.2, 135)).toBe(false);
    expect(detector.push(0.2, 180)).toBe(true);
    expect(detector.latched).toBe(true);
    // The latch fires once; the hook tears down the monitor on detection.
    expect(detector.push(0.2, 225)).toBe(false);

    detector.reset();
    expect(detector.latched).toBe(false);
    expect(detector.speechMs).toBe(0);
  });

  it("rejects short sounds and adapts above steady background noise", () => {
    const blip = createVoiceActivityDetector({ holdMs: 150 });
    expect(blip.push(0.2, 45)).toBe(false); // single 45ms click
    for (let step = 1; step < 8; step += 1) {
      expect(blip.push(0.001, 45 + step * 45)).toBe(false);
    }

    const intermittent = createVoiceActivityDetector({ holdMs: 150 });
    expect(intermittent.push(0.2, 45)).toBe(false);
    expect(intermittent.push(0.001, 90)).toBe(false); // gap leaks accumulated speech
    expect(intermittent.push(0.2, 135)).toBe(false);
    expect(intermittent.push(0.2, 180)).toBe(false);
    expect(intermittent.push(0.2, 225)).toBe(true); // sustained voice after the gap

    const noisy = createVoiceActivityDetector({ holdMs: 150 });
    for (let step = 0; step < 60; step += 1) {
      noisy.push(0.045, step * 45);
    }
    const learnedFloor = noisy.noiseFloor;
    expect(learnedFloor).toBeGreaterThan(0.035);
    // 0.11 used to be speech, but now sits under the learned noise gate.
    for (let step = 0; step < 6; step += 1) {
      expect(noisy.push(0.11, 2_800 + step * 45)).toBe(false);
    }
    // A clearly louder voice still opens the gate.
    for (let step = 0; step < 4; step += 1) {
      expect(noisy.push(0.24, 3_070 + step * 45)).toBe(step === 3);
    }
  });
});

describe("voice call error policy", () => {
  it("separates fatal microphone errors, recoverable connection errors, and final errors", () => {
    expect(classifyVoiceCallError(null)).toBe("none");
    expect(classifyVoiceCallError("Microphone access is blocked by the browser.")).toBe("fatal");
    expect(classifyVoiceCallError("No working microphone was found.")).toBe("fatal");
    expect(
      classifyVoiceCallError(
        "I couldn't transcribe that recording. Check your connection and try again.",
      ),
    ).toBe("reconnect");
    expect(classifyVoiceCallError("Voice transcription is unavailable right now.")).toBe(
      "reconnect",
    );
    expect(classifyVoiceCallError("I couldn't make out any words in that recording.")).toBe(
      "stop",
    );
    expect(classifyVoiceCallError("Voice input limit reached. Please wait and try again.")).toBe(
      "stop",
    );
  });
});
