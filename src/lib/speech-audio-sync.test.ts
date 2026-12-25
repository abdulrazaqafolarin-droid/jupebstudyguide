import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REST_AVATAR_SPEECH_FRAME,
  extractSpeechEnvelope,
  sampleSpeechEnvelope,
  type SpeechEnvelope,
} from "./avatar-speech";
import {
  attachSpeechPlayback,
  decodeSpeechBlob,
  detachSpeechPlayback,
  readSpeechPlaybackFrame,
  resetSpeechPlaybackSync,
} from "./speech-audio-sync";

function fakeAudio(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    paused: false,
    ended: false,
    muted: false,
    volume: 1,
    currentTime: 0,
    ...overrides,
  } as unknown as HTMLAudioElement;
}

function envelope(): SpeechEnvelope {
  return {
    frameRate: 50,
    frameCount: 3,
    frames: new Float32Array([
      0, 1 / 3, 1 / 3, 1 / 3,
      0.85, 0.1, 0.3, 0.6,
      0.35, 0.55, 0.3, 0.15,
    ]),
  };
}

describe("speech playback sync", () => {
  beforeEach(() => resetSpeechPlaybackSync());
  afterEach(() => {
    resetSpeechPlaybackSync();
    vi.unstubAllGlobals();
  });

  it("reads the decoded envelope at the audio element's real playback time", () => {
    const env = envelope();
    const audio = fakeAudio({ currentTime: 0.02 });
    attachSpeechPlayback(audio, env);

    const first = readSpeechPlaybackFrame();
    expect(first).toEqual(sampleSpeechEnvelope(env, 0.02));
    expect(first.active).toBe(true);

    audio.currentTime = 0.045;
    const second = readSpeechPlaybackFrame();
    expect(second.active).toBe(true);
    expect(second.viseme).toBe("round");
    expect(second.openness).not.toBe(first.openness);
  });

  it("closes the mouth immediately when audio pauses, ends, mutes or detaches", () => {
    const env = envelope();
    const audio = fakeAudio({ currentTime: 0.02 });
    attachSpeechPlayback(audio, env);
    expect(readSpeechPlaybackFrame().active).toBe(true);

    audio.paused = true;
    expect(readSpeechPlaybackFrame()).toEqual(REST_AVATAR_SPEECH_FRAME);

    audio.paused = false;
    audio.muted = true;
    expect(readSpeechPlaybackFrame()).toEqual(REST_AVATAR_SPEECH_FRAME);

    audio.muted = false;
    audio.volume = 0;
    expect(readSpeechPlaybackFrame()).toEqual(REST_AVATAR_SPEECH_FRAME);

    audio.volume = 1;
    audio.ended = true;
    expect(readSpeechPlaybackFrame()).toEqual(REST_AVATAR_SPEECH_FRAME);

    audio.ended = false;
    expect(readSpeechPlaybackFrame().active).toBe(true);
    detachSpeechPlayback(audio);
    expect(readSpeechPlaybackFrame()).toEqual(REST_AVATAR_SPEECH_FRAME);
  });

  it("does not let a stale detach clear a newer beat", () => {
    const env = envelope();
    const oldAudio = fakeAudio({ currentTime: 0.02 });
    const newAudio = fakeAudio({ currentTime: 0.025 });
    attachSpeechPlayback(oldAudio, env);
    attachSpeechPlayback(newAudio, env);
    detachSpeechPlayback(oldAudio);
    expect(readSpeechPlaybackFrame().active).toBe(true);
    detachSpeechPlayback(newAudio);
    expect(readSpeechPlaybackFrame()).toEqual(REST_AVATAR_SPEECH_FRAME);
  });

  it("decodes a real audio blob into an envelope and survives decode failure", async () => {
    const sampleRate = 8_000;
    const samples = new Float32Array(sampleRate / 2);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = Math.sin((2 * Math.PI * 500 * index) / sampleRate) * 0.6;
    }
    const expectedEnvelope = extractSpeechEnvelope(samples, sampleRate);

    class FakeOfflineAudioContext {
      decodeAudioData(data: ArrayBuffer) {
        expect(data.byteLength).toBe(2);
        return Promise.resolve({
          sampleRate,
          length: samples.length,
          getChannelData: () => samples,
        });
      }
      async close() {}
    }
    vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);

    const blob = new Blob([new Uint8Array([1, 2])], { type: "audio/mpeg" });
    const decoded = await decodeSpeechBlob(blob);
    expect(decoded).toEqual(expectedEnvelope);

    // Attaching the blob resolves the cached promise and starts tracking.
    const audio = fakeAudio({ currentTime: 0.2 });
    attachSpeechPlayback(audio, blob);
    await vi.waitFor(() => expect(readSpeechPlaybackFrame().active).toBe(true));

    // Malformed clip: no waveform, no throw, avatar rests while audio plays.
    class FailingOfflineAudioContext extends FakeOfflineAudioContext {
      decodeAudioData() {
        return Promise.reject(new Error("bad audio"));
      }
    }
    vi.stubGlobal("OfflineAudioContext", FailingOfflineAudioContext);
    expect(await decodeSpeechBlob(new Blob(["bad"]))).toBeNull();
    const failedAudio = fakeAudio({ currentTime: 0.2 });
    attachSpeechPlayback(failedAudio, new Blob(["bad"]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readSpeechPlaybackFrame()).toEqual(REST_AVATAR_SPEECH_FRAME);
  });
});
