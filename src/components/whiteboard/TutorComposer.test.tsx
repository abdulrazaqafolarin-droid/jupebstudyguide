import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TutorComposer } from "./TutorComposer";

const bargeMock = vi.hoisted(() => ({
  enabled: false,
  trigger: null as (() => void) | null,
}));

vi.mock("@/hooks/useVoiceBargeIn", () => ({
  useVoiceBargeIn: ({
    enabled,
    onBargeIn,
  }: {
    enabled: boolean;
    onBargeIn: () => void;
  }) => {
    bargeMock.enabled = enabled;
    bargeMock.trigger = onBargeIn;
  },
}));

type FakeRecognitionInstance = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

let lastRecognition: FakeRecognitionInstance | null = null;

class FakeSpeechRecognition implements FakeRecognitionInstance {
  continuous = false;
  interimResults = false;
  lang = "";
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;

  constructor() {
    // Track the live instance so the test can play back a transcript.
    lastRecognition = this as FakeRecognitionInstance;
  }

  start() {}

  stop() {
    this.onend?.();
  }

  abort() {
    this.onend?.();
  }
}

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported = vi.fn(() => true);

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
    this.ondataavailable?.({
      data: new Blob(["fake audio"], { type: "audio/webm;codecs=opus" }),
    });
    this.onstop?.();
  });

  constructor(stream: MediaStream) {
    this.stream = stream;
    FakeMediaRecorder.instances.push(this);
  }
}

function enableRecorderFallback() {
  FakeMediaRecorder.instances = [];
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  Object.defineProperty(window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn() }],
      } as unknown as MediaStream),
    },
  });
}

function setup(overrides: Partial<Parameters<typeof TutorComposer>[0]> = {}) {
  const props: Parameters<typeof TutorComposer>[0] = {
    value: "",
    onChange: vi.fn(),
    onSend: vi.fn(),
    attachment: null,
    processing: false,
    onPickFile: vi.fn(),
    onClearAttachment: vi.fn(),
    ...overrides,
  };
  const result = render(<TutorComposer {...props} />);
  return Object.assign(props, {
    rerender(next: Partial<Parameters<typeof TutorComposer>[0]>) {
      Object.assign(props, next);
      result.rerender(<TutorComposer {...props} />);
    },
  });
}

function emitFinalResult(transcript: string) {
  lastRecognition?.onresult?.({
    resultIndex: 0,
    results: [{ isFinal: true, 0: { transcript } }],
  });
}

async function finishSpokenTurn(transcript: string) {
  await act(async () => {
    emitFinalResult(transcript);
    lastRecognition?.stop();
  });
}

async function triggerNetworkFallbackOntoRecorder() {
  await act(async () => {
    lastRecognition?.onerror?.({ error: "network" });
  });
  await waitFor(() => expect(FakeMediaRecorder.instances.length).toBeGreaterThan(0));
  const recorder = FakeMediaRecorder.instances[FakeMediaRecorder.instances.length - 1];
  await waitFor(() => expect(recorder.state).toBe("recording"));
  return recorder;
}

describe("TutorComposer", () => {
  beforeEach(() => {
    lastRecognition = null;
    bargeMock.enabled = false;
    bargeMock.trigger = null;
    vi.stubGlobal("SpeechRecognition", FakeSpeechRecognition);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window.navigator, "mediaDevices");
    FakeMediaRecorder.instances = [];
    bargeMock.enabled = false;
    bargeMock.trigger = null;
  });

  it("tucks camera, photo and file into one plus tray", async () => {
    setup();
    expect(screen.queryByRole("button", { name: "Camera" })).not.toBeInTheDocument();

    const plus = screen.getByRole("button", { name: "Add a photo or file" });
    fireEvent.click(plus);
    expect(await screen.findByRole("button", { name: /Camera/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Photo/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /File/ })).toBeInTheDocument();

    // Closing the tray keeps the bar calm again.
    fireEvent.click(screen.getByRole("button", { name: "Close the photo and file tray" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Camera/ })).not.toBeInTheDocument(),
    );
  });

  it("passes the chosen photo or file to the caller", async () => {
    const props = setup();
    fireEvent.click(screen.getByRole("button", { name: "Add a photo or file" }));
    const file = new File(["x"], "page.png", { type: "image/png" });
    const input = document.querySelector<HTMLInputElement>('input[accept="image/*"]');
    expect(input).not.toBeNull();
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });
    expect(props.onPickFile).toHaveBeenCalledWith(file);
  });

  it("toggles the microphone between listening and muted", async () => {
    const props = setup();
    const mic = screen.getByRole("button", { name: "Unmute the microphone" });
    expect(mic).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(mic);
    expect(screen.getByRole("button", { name: "Mute the microphone" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    lastRecognition?.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: "draw a triangle" } }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Mute the microphone" }));

    await waitFor(() =>
      expect(props.onChange).toHaveBeenCalledWith("draw a triangle"),
    );
    expect(screen.getByRole("button", { name: "Unmute the microphone" })).toBeInTheDocument();
  });

  it("appends dictated words to what is already typed", async () => {
    const props = setup({ value: "Please" });
    fireEvent.click(screen.getByRole("button", { name: "Unmute the microphone" }));
    lastRecognition?.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: "explain the graph" } }],
    });
    lastRecognition?.stop();
    await waitFor(() =>
      expect(props.onChange).toHaveBeenCalledWith("Please explain the graph"),
    );
  });

  it("starts a hands-free voice call and keeps it live after sending a spoken turn", async () => {
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    const props = setup({
      value: "typed draft",
      onVoiceSend,
      onVoiceStart,
      onVoiceEnd,
    });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    expect(onVoiceStart).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "listening");
    expect(screen.getByRole("status")).toHaveTextContent("Voice call · Listening");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Speak naturally, then pause when you are done.",
    );
    expect(screen.getByRole("button", { name: "End voice call" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await act(async () => {
      lastRecognition?.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: false, 0: { transcript: "what happens to voltage" } }],
      });
    });
    expect(screen.getByRole("status")).toHaveTextContent("“what happens to voltage”");
    expect(onVoiceSend).not.toHaveBeenCalled();

    await finishSpokenTurn("what happens to voltage");
    await waitFor(() =>
      expect(onVoiceSend).toHaveBeenCalledWith("what happens to voltage"),
    );
    expect(props.onChange).not.toHaveBeenCalled();
    expect(props.onSend).not.toHaveBeenCalled();
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start voice call" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "thinking");
    expect(screen.queryByText(/Transcrib/i)).not.toBeInTheDocument();
  });

  it("automatically listens again after the tutor settles so turns continue without touching the mic", async () => {
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    const props = setup({ onVoiceSend, onVoiceStart, onVoiceEnd });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    const firstRecognition = lastRecognition;
    await finishSpokenTurn("first question");
    await waitFor(() => expect(onVoiceSend).toHaveBeenNthCalledWith(1, "first question"));

    // While the tutor thinks/speaks, the call stays live but does not re-open.
    props.rerender({ tutorBusy: true, tutorSpeaking: false });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(lastRecognition).toBe(firstRecognition);
    expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "thinking");
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();

    // The reply settles: the call listens by itself shortly after.
    props.rerender({ tutorBusy: false, tutorSpeaking: false });
    await waitFor(() => expect(lastRecognition).not.toBe(firstRecognition), {
      timeout: 2_000,
    });
    expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "listening");
    expect(onVoiceStart).toHaveBeenCalledTimes(2);

    await finishSpokenTurn("second question");
    await waitFor(() => expect(onVoiceSend).toHaveBeenNthCalledWith(2, "second question"));
    await waitFor(() => expect(onVoiceStart).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
  });

  it("stops playback and listens immediately when the student barges in over the tutor", async () => {
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    const props = setup({ onVoiceSend, onVoiceStart, onVoiceEnd });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    await finishSpokenTurn("first question");
    await waitFor(() => expect(onVoiceSend).toHaveBeenNthCalledWith(1, "first question"));
    props.rerender({ tutorBusy: true, tutorSpeaking: true });
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(bargeMock.enabled).toBe(true));
    expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "speaking");

    await act(async () => {
      bargeMock.trigger?.();
    });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "listening"),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Voice call · Listening");
    expect(onVoiceStart).toHaveBeenCalledTimes(2);
    expect(bargeMock.enabled).toBe(false);

    await finishSpokenTurn("wait, explain that again");
    await waitFor(() =>
      expect(onVoiceSend).toHaveBeenNthCalledWith(2, "wait, explain that again"),
    );
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
  });

  it("shows thinking during recorded fallback transcription and still sends the transcript", async () => {
    enableRecorderFallback();
    let resolveTranscription: ((text: string) => void) | null = null;
    const transcribe = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveTranscription = resolve;
        }),
    );
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    const props = setup({
      onVoiceSend,
      onVoiceStart,
      onVoiceEnd,
      transcribe,
    });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    const recorder = await triggerNetworkFallbackOntoRecorder();
    await act(async () => {
      recorder.stop();
    });
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));

    expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "transcribing");
    expect(screen.getByRole("status")).toHaveTextContent("Voice call · Thinking");
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel voice message" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Transcrib/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/switching to recorded voice/i)).not.toBeInTheDocument();

    await act(async () => {
      resolveTranscription?.("server voice turn");
      await Promise.resolve();
    });
    await waitFor(() => expect(onVoiceSend).toHaveBeenCalledWith("server voice turn"));
    expect(props.onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
  });

  it("lets the student finish a recorded call-mode turn without ending the call", async () => {
    enableRecorderFallback();
    const transcribe = vi.fn().mockResolvedValue("server voice turn");
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    setup({ onVoiceSend, onVoiceStart, onVoiceEnd, transcribe });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    await triggerNetworkFallbackOntoRecorder();
    fireEvent.click(screen.getByRole("button", { name: "Finish speaking and send now" }));

    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onVoiceSend).toHaveBeenCalledWith("server voice turn"));
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start voice call" })).not.toBeInTheDocument();
  });

  it("keeps the microphone warm between hands-free recorded call turns", async () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    const trackStop = vi.fn();
    const track = { stop: trackStop, readyState: "live" };
    const stream = {
      getTracks: () => [track],
      getAudioTracks: () => [track],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    Object.defineProperty(window.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    FakeMediaRecorder.instances = [];
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
    const transcribe = vi.fn().mockResolvedValue("server voice turn");
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    const props = setup({ onVoiceSend, onVoiceStart, onVoiceEnd, transcribe });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1));
    await waitFor(() => expect(FakeMediaRecorder.instances[0].state).toBe("recording"));
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Finish speaking and send now" }));
    await waitFor(() => expect(onVoiceSend).toHaveBeenCalledWith("server voice turn"));
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(trackStop).not.toHaveBeenCalled();

    // The tutor settles, then the call arms the mic again without requesting
    // the microphone a second time.
    props.rerender({ tutorBusy: true, tutorSpeaking: false });
    await act(async () => {
      await Promise.resolve();
    });
    props.rerender({ tutorBusy: false, tutorSpeaking: false });
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(2), {
      timeout: 2_000,
    });
    await waitFor(() => expect(FakeMediaRecorder.instances[1].state).toBe("recording"));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(FakeMediaRecorder.instances[1].stream).toBe(stream);
    expect(trackStop).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Finish speaking and send now" }));
    await waitFor(() => expect(onVoiceSend).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));
    await waitFor(() => expect(trackStop).toHaveBeenCalledTimes(1));
  });

  it("reconnects with backoff after a transient transcription failure without ending the call", async () => {
    enableRecorderFallback();
    const transcribe = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("Voice transcription is unavailable right now. Check your connection and try again."),
      );
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    setup({ onVoiceSend, onVoiceStart, onVoiceEnd, transcribe });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    await waitFor(() => expect(lastRecognition).not.toBeNull());
    const firstRecognition = lastRecognition;
    const recorder = await triggerNetworkFallbackOntoRecorder();
    await act(async () => {
      recorder.stop();
    });
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "reconnecting"),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Voice call · Reconnecting");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
    expect(onVoiceSend).not.toHaveBeenCalled();

    await waitFor(() => expect(lastRecognition).not.toBe(firstRecognition), {
      timeout: 2_500,
    });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "listening"),
    );
    expect(onVoiceStart).toHaveBeenCalledTimes(2);
    expect(onVoiceEnd).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ends the call on blocked microphone with the alert visible", async () => {
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    setup({ onVoiceSend, onVoiceStart, onVoiceEnd });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    expect(onVoiceStart).toHaveBeenCalledTimes(1);
    await act(async () => {
      lastRecognition?.onerror?.({ error: "not-allowed" });
    });

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Microphone access is blocked"),
    );
    expect(onVoiceSend).not.toHaveBeenCalled();
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeInTheDocument();
  });

  it("ends the call with the alert visible after a terminal transcription failure", async () => {
    enableRecorderFallback();
    const transcribe = vi
      .fn()
      .mockRejectedValue(
        new Error("I couldn't make out any words in that recording. Tap the microphone and try again."),
      );
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    setup({ onVoiceSend, onVoiceStart, onVoiceEnd, transcribe });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    const recorder = await triggerNetworkFallbackOntoRecorder();
    await act(async () => {
      recorder.stop();
    });
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("I couldn't make out any words"),
    );
    expect(onVoiceSend).not.toHaveBeenCalled();
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeInTheDocument();
  });

  it("ends the call cleanly without sending when End voice call is tapped while listening", async () => {
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    setup({ onVoiceSend, onVoiceStart, onVoiceEnd });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    expect(lastRecognition).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));

    expect(onVoiceSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
  });

  it("ends the call and cancels an in-flight transcription without sending", async () => {
    enableRecorderFallback();
    const transcribe = vi.fn(() => new Promise<string>(() => undefined));
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    setup({ onVoiceSend, onVoiceStart, onVoiceEnd, transcribe });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    const recorder = await triggerNetworkFallbackOntoRecorder();
    await act(async () => {
      recorder.stop();
    });
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("status")).toHaveAttribute("data-voice-call-status", "transcribing");

    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(onVoiceSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("hides the microphone when the browser cannot listen", () => {
    vi.unstubAllGlobals();
    setup();
    expect(screen.queryByRole("button", { name: /microphone/i })).not.toBeInTheDocument();
  });
});
