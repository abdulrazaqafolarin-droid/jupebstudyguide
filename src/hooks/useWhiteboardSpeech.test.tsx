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
  static instances: FakeAudioContext[] = [];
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

  constructor() {
    FakeAudioContext.instances.push(this);
  }
}

class FakeMediaRecorder {
  static isTypeSupported = vi.fn((mimeType: string) => mimeType === "audio/webm;codecs=opus");
  static instances: FakeMediaRecorder[] = [];

  mimeType = "audio/webm;codecs=opus";
  state: "inactive" | "recording" = "inactive";
  stream: MediaStream;
  options?: MediaRecorderOptions;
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

  constructor(stream: MediaStream, options?: MediaRecorderOptions) {
    this.stream = stream;
    this.options = options;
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
    FakeAudioContext.instances = [];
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

  it("records with server transcription while browser recognition supplies live captions", async () => {
    const speech = setup({ value: "Please" });
    expect(speech.result.current.supported).toBe(true);

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    await waitFor(() => expect(recognitions).toHaveLength(1));
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    expect(FakeMediaRecorder.instances[0].mimeType).toBe("audio/webm;codecs=opus");
    expect(FakeMediaRecorder.instances[0].options?.audioBitsPerSecond).toBe(48_000);
    expect(recognitions[0].lang).toBe("yo-NG");
    expect(speech.result.current.notice).toContain("tap the microphone again to finish");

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
    expect(speech.transcribe).toHaveBeenCalledTimes(1);
    const [audio, mimeType, options] = speech.transcribe.mock.calls[0];
    expect(audio).toBeInstanceOf(Blob);
    expect(mimeType).toBe("audio/webm");
    expect(options).toMatchObject({ examProgramId: "jamb", language: "yo" });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(speech.onChange).toHaveBeenLastCalledWith("Please server transcript");
    expect(speech.result.current.error).toBeNull();
  });

  it("keeps browser recognition as the final path when recording is unavailable", async () => {
    vi.stubGlobal("MediaRecorder", undefined);
    const speech = setup({ value: "Please" });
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

  it("keeps recording when optional caption recognition fails", async () => {
    const speech = setup();
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    await waitFor(() => expect(recognitions).toHaveLength(1));

    act(() => recognitions[0].onerror?.({ error: "network" }));
    expect(speech.result.current.status).toBe("recording");
    expect(speech.result.current.error).toBeNull();

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("idle"));
    expect(speech.transcribe).toHaveBeenCalledTimes(1);
    expect(speech.onChange).toHaveBeenLastCalledWith("server transcript");
  });

  it("surfaces a track ending or recorder error without sending partial audio", async () => {
    const listeners = new Map<string, () => void>();
    const track = {
      stop: vi.fn(),
      addEventListener: vi.fn((type: string, listener: () => void) => {
        listeners.set(type, listener);
      }),
      removeEventListener: vi.fn(),
    };
    getUserMedia.mockResolvedValueOnce({
      getTracks: () => [track],
    } as unknown as MediaStream);
    const spoken = setup();
    act(() => spoken.result.current.toggle());
    await waitFor(() => expect(spoken.result.current.status).toBe("recording"));
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1));
    act(() => {
      listeners.get("ended")?.();
      FakeMediaRecorder.instances[0].onerror?.();
    });
    await waitFor(() =>
      expect(spoken.result.current.error).toContain(
        "Microphone recording stopped unexpectedly",
      ),
    );
    expect(spoken.result.current.status).toBe("idle");
    expect(spoken.transcribe).not.toHaveBeenCalled();
    expect(spoken.onChange).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
  });

  it("submits the server transcript of a call-mode recording and leaves the typed draft untouched", async () => {
    const onSubmit = vi.fn();
    const speech = setup({ value: "typed draft", onSubmit });

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    await waitFor(() => expect(recognitions).toHaveLength(1));
    act(() => emitRecognitionText(recognitions[0], "explain voltage", true));
    expect(speech.result.current.interim).toBe("explain voltage");
    act(() => speech.result.current.toggle());

    await waitFor(() => expect(speech.result.current.status).toBe("idle"));
    expect(speech.transcribe).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("server transcript");
    expect(speech.onChange).not.toHaveBeenCalled();
    expect(speech.getValue()).toBe("typed draft");
  });

  it("submits a call-mode recording transcript directly when caption recognition is unavailable", async () => {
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

  it("keeps a warm microphone stream and audio graph across call turns until the call ends", async () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const trackStop = vi.fn();
    const track = { stop: trackStop, readyState: "live" };
    const stream = {
      getTracks: () => [track],
      getAudioTracks: () => [track],
    } as unknown as MediaStream;
    getUserMedia.mockReset().mockResolvedValue(stream);
    const onSubmit = vi.fn();
    const speech = setup({ onSubmit, warmCapture: true, disabled: false });

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.instances).toHaveLength(1);

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("idle"));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    // A normal stop between call turns leaves the microphone and audio graph warm.
    expect(trackStop).not.toHaveBeenCalled();
    expect(FakeAudioContext.instances[0].close).not.toHaveBeenCalled();

    // The composer disables speech while the tutor thinks, but the warm stream survives.
    speech.rerender({ warmCapture: true, disabled: true, onSubmit });
    await act(async () => {
      await Promise.resolve();
    });
    expect(trackStop).not.toHaveBeenCalled();
    expect(FakeAudioContext.instances[0].close).not.toHaveBeenCalled();

    speech.rerender({ warmCapture: true, disabled: false, onSubmit });
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(2));
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(FakeMediaRecorder.instances[1].stream).toBe(stream);
    expect(FakeMediaRecorder.instances[1].options?.audioBitsPerSecond).toBe(48_000);
    expect(FakeAudioContext.instances).toHaveLength(1);

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(trackStop).not.toHaveBeenCalled();

    // Ending the call releases the warm resources immediately.
    speech.rerender({ warmCapture: false, disabled: false, onSubmit });
    await waitFor(() => expect(trackStop).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(FakeAudioContext.instances[0].close).toHaveBeenCalled());
  });

  it("releases the warm capture when the student cancels voice", async () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const trackStop = vi.fn();
    const track = { stop: trackStop, readyState: "live" };
    getUserMedia.mockReset().mockResolvedValue({
      getTracks: () => [track],
      getAudioTracks: () => [track],
    } as unknown as MediaStream);
    const speech = setup({ onSubmit: vi.fn(), warmCapture: true });

    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("recording"));
    act(() => speech.result.current.toggle());
    await waitFor(() => expect(speech.result.current.status).toBe("idle"));
    expect(trackStop).not.toHaveBeenCalled();

    act(() => speech.result.current.cancel());
    await waitFor(() => expect(trackStop).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(FakeAudioContext.instances[0].close).toHaveBeenCalled());
  });

  it("ends a call-mode turn after about 850 ms of silence instead of waiting 1.4 s", async () => {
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
    const recorder = FakeMediaRecorder.instances[0];
    expect(recorder.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      now = 100;
      vi.advanceTimersByTime(50);
    });
    FakeAnalyserNode.loud = false;
    await act(async () => {
      now = 900;
      vi.advanceTimersByTime(50);
    });
    expect(recorder.stop).not.toHaveBeenCalled();

    await act(async () => {
      now = 950;
      vi.advanceTimersByTime(50);
    });
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledWith("server transcript");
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

  it("records and transcribes when browser speech recognition is unavailable", async () => {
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
    getUserMedia.mockRejectedValueOnce(
      Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }),
    );
    const speech = setup();
    act(() => speech.result.current.toggle());
    await waitFor(() =>
      expect(speech.result.current.error).toContain("Microphone access is blocked"),
    );
    expect(speech.result.current.status).toBe("idle");
    expect(speech.onChange).not.toHaveBeenCalled();

    const failing = setup({ value: "" });
    failing.transcribe.mockRejectedValueOnce(new Error("Voice input limit reached. Please wait."));
    act(() => failing.result.current.toggle());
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
