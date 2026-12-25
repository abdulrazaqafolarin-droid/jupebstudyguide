import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useWhiteboardSpeech,
  type UseWhiteboardSpeechOptions,
  type WhiteboardTranscriber,
} from "./useWhiteboardSpeech";

type FakeRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
};

let recognitions: FakeRecognition[] = [];

class FakeSpeechRecognition implements FakeRecognition {
  continuous = false;
  interimResults = false;
  lang = "";
  start = vi.fn();
  stop = vi.fn(() => {
    this.onend?.();
  });
  abort = vi.fn(() => {
    this.onend?.();
  });
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error?: string; message?: string }) => void) | null = null;
  onend: (() => void) | null = null;

  constructor() {
    recognitions.push(this);
  }
}

class FakeAnalyserNode {
  static loud = true;
  fftSize = 512;
  connect = vi.fn();
  disconnect = vi.fn();

  getByteTimeDomainData(samples: Uint8Array) {
    samples.fill(FakeAnalyserNode.loud ? 180 : 128);
  }
}

class FakeAudioContext {
  state = "running";
  destination = {};
  createMediaStreamSource = vi.fn(() => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  createAnalyser = vi.fn(() => new FakeAnalyserNode());
  createGain = vi.fn(() => ({
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  resume = vi.fn().mockResolvedValue(undefined);
  close = vi.fn().mockResolvedValue(undefined);
}

class FakeMediaRecorder {
  static isTypeSupported = vi.fn((mimeType: string) => mimeType === "audio/webm;codecs=opus");
  static instances: FakeMediaRecorder[] = [];

  mimeType = "audio/webm;codecs=opus";
  state: "inactive" | "recording" = "inactive";
  stream: MediaStream;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  start = vi.fn(() => {
    this.state = "recording";
  });
  stop = vi.fn(() => {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["fake audio"], { type: "audio/webm;codecs=opus" }) });
    this.onstop?.();
  });

  constructor(stream: MediaStream) {
    this.stream = stream;
    FakeMediaRecorder.instances.push(this);
  }
}

const getUserMedia = vi.fn();

function setup(options: Partial<UseWhiteboardSpeechOptions> = {}) {
  const transcribeImpl: WhiteboardTranscriber = async () => "server transcript";
  const transcribe = vi.fn(transcribeImpl);
  let value = options.value ?? "";
  const onChange = vi.fn((next: string) => {
    value = next;
  });
  const { result, rerender, unmount } = renderHook(
    (props: Partial<UseWhiteboardSpeechOptions>) => {
      const nextOptions: UseWhiteboardSpeechOptions = {
        value,
        onChange,
        examProgramId: "jamb",
        language: "yo",
        transcribe,
        ...props,
      };
      if (typeof props.value === "string") value = props.value;
      return useWhiteboardSpeech(nextOptions);
    },
    { initialProps: options },
  );
  return { result, rerender, unmount, transcribe, onChange, getValue: () => value };
}

function emitRecognitionText(recognition: FakeRecognition, text: string, isFinal = false) {
  recognition.onresult?.({
    resultIndex: 0,
    results: [{ isFinal, 0: { transcript: text } }],
  });
}

describe("useWhiteboardSpeech", () => {
  beforeEach(() => {
    recognitions = [];
    FakeAnalyserNode.loud = true;
    FakeMediaRecorder.instances = [];
    getUserMedia.mockReset().mockResolvedValue({
      getTracks: () => [{ stop: vi.fn() }],
    } as unknown as MediaStream);
    vi.stubGlobal("SpeechRecognition", FakeSpeechRecognition);
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
    Object.defineProperty(window.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    FakeAnalyserNode.loud = true;
    Reflect.deleteProperty(window.navigator, "mediaDevices");
  });

  it("uses browser recognition, exposes live text and appends the final utterance", async () => {
    const speech = setup({ value: "Please" });
    expect(speech.result.current.supported).toBe(true);

    act(() => speech.result.current.toggle());
    expect(recognitions).toHaveLength(1);
    expect(recognitions[0].lang).toBe("yo-NG");
    expect(speech.result.current.status).toBe("listening");

    act(() => emitRecognitionText(recognitions[0], "explain", false));
    expect(speech.result.current.interim).toBe("explain");
    act(() =>
      recognitions[0].onresult?.({
        resultIndex: 1,
        results: [
          { isFinal: true, 0: { transcript: "explain" } },
          { isFinal: false, 0: { transcript: "projectile motion" } },
        ],
      }),
    );
    expect(speech.result.current.interim).toBe("explain projectile motion");

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("idle"));
    expect(speech.onChange).toHaveBeenLastCalledWith("Please explain projectile motion");
    expect(speech.transcribe).not.toHaveBeenCalled();
  });

  it("falls back to bounded server recording when browser speech fails", async () => {
    const speech = setup();
    act(() => speech.result.current.toggle());
    expect(recognitions[0].start).toHaveBeenCalled();

    await act(async () => {
      recognitions[0].onerror?.({ error: "network" });
    });
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    expect(speech.result.current.notice).toContain("switching to recorded voice input");
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    expect(FakeMediaRecorder.instances[0].mimeType).toBe("audio/webm;codecs=opus");

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("transcribing"));
    expect(speech.transcribe).toHaveBeenCalledTimes(1);
    const [audio, mimeType, options] = speech.transcribe.mock.calls[0];
    expect(audio).toBeInstanceOf(Blob);
    expect(mimeType).toBe("audio/webm");
    expect(options).toMatchObject({ examProgramId: "jamb", language: "yo" });
    expect(options.signal).toBeInstanceOf(AbortSignal);

    await waitFor(() => expect(speech.result.current.status).toBe("idle"));
    expect(speech.onChange).toHaveBeenLastCalledWith("server transcript");
    expect(speech.result.current.error).toBeNull();
  });

  it("submits a call-mode browser utterance directly when recognition ends", async () => {
    const onSubmit = vi.fn();
    const speech = setup({ value: "typed draft", onSubmit });

    act(() => speech.result.current.toggle());
    act(() => emitRecognitionText(recognitions[0], "explain voltage", true));
    act(() => recognitions[0].onend?.());

    await waitFor(() => expect(speech.result.current.status).toBe("idle"));
    expect(onSubmit).toHaveBeenCalledWith("explain voltage");
    expect(speech.onChange).not.toHaveBeenCalled();
    expect(speech.getValue()).toBe("typed draft");
  });

  it("submits a call-mode recorder fallback transcript directly", async () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    const onSubmit = vi.fn();
    const speech = setup({ value: "typed draft", onSubmit });

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("idle"));

    expect(speech.transcribe).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("server transcript");
    expect(speech.onChange).not.toHaveBeenCalled();
    expect(speech.getValue()).toBe("typed draft");
  });

  it("auto-sends a call-mode recorder turn after speech is followed by silence", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"],
    });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const onSubmit = vi.fn();
    const speech = setup({ onSubmit });

    await act(async () => {
      speech.result.current.toggle();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    const recorder = FakeMediaRecorder.instances[0];
    expect(recorder.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      now = 100;
      vi.advanceTimersByTime(100);
    });
    expect(recorder.stop).not.toHaveBeenCalled();

    FakeAnalyserNode.loud = false;
    await act(async () => {
      now = 1500;
      vi.advanceTimersByTime(1400);
    });
    expect(recorder.stop).toHaveBeenCalledTimes(1);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledWith("server transcript");
    expect(speech.onChange).not.toHaveBeenCalled();
  });

  it("discards an empty call-mode recording instead of sending silence to transcription", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"],
    });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    FakeAnalyserNode.loud = false;
    const onSubmit = vi.fn();
    const speech = setup({ onSubmit });

    await act(async () => {
      speech.result.current.toggle();
      await Promise.resolve();
      await Promise.resolve();
    });
    const recorder = FakeMediaRecorder.instances[0];
    expect(recorder.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      now = 10_000;
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(speech.transcribe).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(speech.result.current.status).toBe("idle");
    expect(speech.result.current.error).toBeNull();
    expect(speech.result.current.notice).toBeNull();
  });

  it("transcribes a call-mode recording when the audio meter is suspended instead of discarding forever", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"],
    });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("SpeechRecognition", undefined);
    class SuspendedAudioContext extends FakeAudioContext {
      state = "suspended";
    }
    vi.stubGlobal("AudioContext", SuspendedAudioContext);
    FakeAnalyserNode.loud = false;
    const onSubmit = vi.fn();
    const speech = setup({ onSubmit });

    await act(async () => {
      speech.result.current.toggle();
      await Promise.resolve();
      await Promise.resolve();
    });
    const recorder = FakeMediaRecorder.instances[0];
    expect(recorder.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      now = 10_000;
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(speech.transcribe).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("server transcript");
    expect(speech.result.current.error).toBeNull();
  });

  it("bounds and transcribes a call-mode recording when WebAudio is unavailable", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"],
    });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("AudioContext", undefined);
    const onSubmit = vi.fn();
    const speech = setup({ onSubmit });

    await act(async () => {
      speech.result.current.toggle();
      await Promise.resolve();
      await Promise.resolve();
    });
    const recorder = FakeMediaRecorder.instances[0];
    expect(recorder.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      now = 12_000;
      vi.advanceTimersByTime(12_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(speech.transcribe).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("server transcript");
  });

  it("does not use the recorder-only fallback when no browser speech service exists", async () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    const speech = setup();
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    expect(speech.result.current.notice).toContain("tap the microphone again to finish");
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("idle"));
    expect(speech.onChange).toHaveBeenLastCalledWith("server transcript");
  });

  it("surfaces permission and transcription failures without inventing text", async () => {
    const speech = setup();
    act(() => speech.result.current.toggle());
    await act(async () => {
      recognitions[0].onerror?.({ error: "not-allowed" });
    });
    await waitFor(() =>
      expect(speech.result.current.error).toContain("Microphone access is blocked"),
    );
    expect(speech.result.current.status).toBe("idle");
    expect(speech.onChange).not.toHaveBeenCalled();

    const failing = setup({ value: "" });
    failing.transcribe.mockRejectedValueOnce(new Error("Voice input limit reached. Please wait."));
    act(() => failing.result.current.toggle());
    const failingRecognition = recognitions[recognitions.length - 1];
    await act(async () => {
      failingRecognition.onerror?.({ error: "network" });
    });
    await waitFor(() => expect(failing.result.current.status).toBe("recording"));
    act(() => failing.result.current.toggle());
    await waitFor(() => expect(failing.result.current.error).toContain("Voice input limit"));
    expect(failing.onChange).not.toHaveBeenCalled();
  });

  it("cancels an in-flight transcription cleanly", async () => {
    let resolveTranscription: ((text: string) => void) | null = null;
    const signalRef = { current: null as AbortSignal | null };
    const speech = setup({
      transcribe: (_audio, _mime, options) =>
        new Promise<string>((resolve, reject) => {
          signalRef.current = options.signal ?? null;
          signalRef.current?.addEventListener("abort", () => {
            const abortError = new Error("The user aborted the request.");
            abortError.name = "AbortError";
            reject(abortError);
          });
          resolveTranscription = resolve;
        }),
    });
    act(() => speech.result.current.toggle());
    await act(async () => {
      recognitions[0].onerror?.({ error: "network" });
    });
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("transcribing"));
    expect(signalRef.current).not.toBeNull();

    act(() => speech.result.current.cancel());
    expect(signalRef.current?.aborted).toBe(true);
    await act(async () => {
      resolveTranscription?.("late transcript");
      await Promise.resolve();
    });
    expect(speech.onChange).not.toHaveBeenCalled();
    expect(speech.result.current.status).toBe("idle");
    expect(speech.result.current.error).toBeNull();
  });

  it("stops the active recorder, stream and request when the component unmounts", async () => {
    let resolveTranscription: ((text: string) => void) | null = null;
    const signalRef = { current: null as AbortSignal | null };
    const trackStop = vi.fn();
    getUserMedia.mockResolvedValueOnce({
      getTracks: () => [{ stop: trackStop }],
    } as unknown as MediaStream);
    const speech = setup({
      transcribe: (_audio, _mime, options) =>
        new Promise<string>((resolve) => {
          signalRef.current = options.signal ?? null;
          resolveTranscription = resolve;
        }),
    });
    // No SpeechRecognition: go straight to the recorder path.
    vi.stubGlobal("SpeechRecognition", undefined);
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1));
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("transcribing"));
    expect(trackStop).toHaveBeenCalled();
    act(() => speech.unmount());
    expect(signalRef.current?.aborted).toBe(true);
    await act(async () => {
      resolveTranscription?.("late transcript");
      await Promise.resolve();
    });
    expect(speech.onChange).not.toHaveBeenCalled();
  });

  it("reports that voice is unsupported when neither input path exists", () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("MediaRecorder", undefined);
    Reflect.deleteProperty(window.navigator, "mediaDevices");
    const speech = setup();
    expect(speech.result.current.supported).toBe(false);
    act(() => speech.result.current.toggle());
    expect(speech.result.current.error).toContain("Voice input isn't supported");
    expect(speech.onChange).not.toHaveBeenCalled();
  });
});
