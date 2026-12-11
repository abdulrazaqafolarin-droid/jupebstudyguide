import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TutorComposer } from "./TutorComposer";

type FakeRecognitionInstance = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: unknown) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

let lastRecognition: FakeRecognitionInstance | null = null;

class FakeSpeechRecognition implements FakeRecognitionInstance {
  continuous = false;
  interimResults = false;
  lang = "";
  onresult: ((event: unknown) => void) | null = null;
  onerror: (() => void) | null = null;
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

  it("hides the microphone when the browser cannot listen", () => {
    vi.unstubAllGlobals();
    setup();
    expect(screen.queryByRole("button", { name: /microphone/i })).not.toBeInTheDocument();
  });
});
