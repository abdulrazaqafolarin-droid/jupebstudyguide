import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TutorComposer } from "./TutorComposer";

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
  const props = {
    value: "",
    onChange: vi.fn(),
    onSend: vi.fn(),
    attachment: null,
    processing: false,
    onPickFile: vi.fn(),
    onClearAttachment: vi.fn(),
    ...overrides,
  };
  render(<TutorComposer {...props} />);
  return props;
}

describe("TutorComposer", () => {
  beforeEach(() => {
    lastRecognition = null;
    vi.stubGlobal("SpeechRecognition", FakeSpeechRecognition);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window.navigator, "mediaDevices");
    FakeMediaRecorder.instances = [];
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

  it("sends a spoken call-mode turn directly without filling the composer", async () => {
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    const props = setup({
      value: "typed draft",
      onVoiceSend,
      onVoiceStart,
      onVoiceEnd,
    });

    fireEvent.click(screen.getByRole("button", { name: "Ask with your voice" }));
    expect(onVoiceStart).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Listening… speak naturally, then pause or tap the mic to send.",
    );
    expect(screen.getByRole("button", { name: "Send voice message" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    lastRecognition?.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: "what happens to voltage" } }],
    });
    expect(screen.queryByText(/what happens to voltage/)).not.toBeInTheDocument();
    expect(onVoiceSend).not.toHaveBeenCalled();

    lastRecognition?.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: "what happens to voltage" } }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Send voice message" }));

    await waitFor(() =>
      expect(onVoiceSend).toHaveBeenCalledWith("what happens to voltage"),
    );
    expect(props.onChange).not.toHaveBeenCalled();
    expect(props.onSend).not.toHaveBeenCalled();
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Ask with your voice" })).toBeInTheDocument();
    expect(screen.queryByText(/Transcrib/i)).not.toBeInTheDocument();
  });

  it("hides transcription copy behind the call-mode spinner and still sends the transcript", async () => {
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

    fireEvent.click(screen.getByRole("button", { name: "Ask with your voice" }));
    await act(async () => {
      lastRecognition?.onerror?.({ error: "network" });
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send voice message" })).toBeInTheDocument(),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Listening… speak naturally, then pause or tap the mic to send.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Send voice message" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel voice message" })).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Transcrib/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/switching to recorded voice/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel voice message" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await act(async () => {
      resolveTranscription?.("server voice turn");
      await Promise.resolve();
    });
    await waitFor(() => expect(onVoiceSend).toHaveBeenCalledWith("server voice turn"));
    expect(props.onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Ask with your voice" })).toBeInTheDocument();
  });

  it("releases the tutor when a call-mode microphone attempt fails", async () => {
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    setup({ onVoiceSend, onVoiceStart, onVoiceEnd });

    fireEvent.click(screen.getByRole("button", { name: "Ask with your voice" }));
    expect(onVoiceStart).toHaveBeenCalledTimes(1);
    await act(async () => {
      lastRecognition?.onerror?.({ error: "not-allowed" });
    });

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Microphone access is blocked"),
    );
    expect(onVoiceSend).not.toHaveBeenCalled();
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Ask with your voice" })).toBeInTheDocument();
  });

  it("releases the tutor without sending when an in-flight call-mode send is cancelled", async () => {
    enableRecorderFallback();
    const transcribe = vi.fn(() => new Promise<string>(() => undefined));
    const onVoiceSend = vi.fn();
    const onVoiceStart = vi.fn();
    const onVoiceEnd = vi.fn();
    setup({ onVoiceSend, onVoiceStart, onVoiceEnd, transcribe });

    fireEvent.click(screen.getByRole("button", { name: "Ask with your voice" }));
    await act(async () => {
      lastRecognition?.onerror?.({ error: "network" });
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send voice message" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send voice message" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel voice message" })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel voice message" }));
    await waitFor(() => expect(onVoiceEnd).toHaveBeenCalledTimes(1));
    expect(onVoiceSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Ask with your voice" })).toBeInTheDocument();
  });

  it("hides the microphone when the browser cannot listen", () => {
    vi.unstubAllGlobals();
    setup();
    expect(screen.queryByRole("button", { name: /microphone/i })).not.toBeInTheDocument();
  });
});
