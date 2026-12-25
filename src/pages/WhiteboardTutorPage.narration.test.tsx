import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { configure as configureTestingLibrary } from "@testing-library/react";

// The whiteboard streams, draws and speaks; give async queries real headroom
// so a loaded CI machine is not mistaken for a broken lesson.
configureTestingLibrary({ asyncUtilTimeout: 5_000 });

const mocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
  navigate: vi.fn(),
  toast: vi.fn(),
  useAuth: vi.fn(),
  synthesize: vi.fn(),
}));

vi.mock("@/lib/ai-service", () => ({ streamChat: mocks.streamChat }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: mocks.useAuth }));
vi.mock("@/contexts/ExamProgramContext", () => ({
  useExamProgram: () => ({
    programId: "jupeb",
    isJambWorkspace: false,
    program: { id: "jupeb", label: "JUPEB" },
  }),
}));
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mocks.navigate,
}));
vi.mock("sonner", () => ({
  toast: Object.assign(mocks.toast, { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/lib/lesson-narration", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lesson-narration")>();
  return { ...actual, synthesizeNarrationWithRetry: mocks.synthesize };
});

import WhiteboardTutorPage from "./WhiteboardTutorPage";

type Listener = () => void;

/** A minimal media element the page can drive without a browser. */
class FakeAudio {
  static instances: FakeAudio[] = [];
  src: string;
  playbackRate = 1;
  paused = true;
  duration = 6;
  currentTime = 0;
  private listeners = new Map<string, Set<Listener>>();

  constructor(src?: string) {
    this.src = src ?? "";
    FakeAudio.instances.push(this);
  }

  addEventListener(type: string, listener: Listener) {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }

  play() {
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
  }

  /** Fire an audio event (e.g. timeupdate) after changing currentTime. */
  emit(type: string) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  /** Simulate the voice reaching the end of the beat. */
  end() {
    this.currentTime = this.duration;
    for (const listener of [...(this.listeners.get("ended") ?? [])]) listener();
  }
}

const LIVE_REPLY =
  '<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"The idea","body":"Vertical motion decides the flight."},{"kind":"step","label":"Next","body":"Split the motion into two parts."},{"kind":"answer","label":"Answer","body":"The flight time is two seconds."}]}</board>' +
  "<lesson>Gravity only acts downwards.</lesson>";

type FakePageRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

class FakeSpeechRecognition implements FakePageRecognition {
  static current: FakeSpeechRecognition | null = null;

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
  onerror: ((event: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;

  constructor() {
    FakeSpeechRecognition.current = this;
  }
}

function FakeReply() {
  mocks.streamChat.mockImplementationOnce(
    async (
      _system: string,
      _messages: unknown,
      callbacks: { onDelta: (text: string) => void; onDone: () => void },
    ) => {
      callbacks.onDelta(LIVE_REPLY);
      callbacks.onDone();
    },
  );
}

function synthesisTexts() {
  return mocks.synthesize.mock.calls.map(([request]) => String((request as { text: string }).text));
}

describe("whiteboard narration flow", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    window.history.replaceState(null, "", "/");
    FakeSpeechRecognition.current = null;
    vi.stubGlobal("SpeechRecognition", FakeSpeechRecognition);
    mocks.useAuth.mockReturnValue({ user: { id: "wb-user" }, loading: false });
    mocks.toast.mockReturnValue(undefined);
    mocks.synthesize.mockResolvedValue(new Blob(["voice"], { type: "audio/mpeg" }));
    FakeAudio.instances = [];
    vi.stubGlobal("Audio", FakeAudio);
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:voice"),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pre-buffers the next beat and resumes the paused voice in place", async () => {
    FakeReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Start a Physics lesson" }));

    expect(
      await screen.findByText("Vertical motion decides the flight.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();

    // The tutor's voice for the first beat is already playing, and the opening
    // beat is synthesised once even though the prefetch effect runs too.
    await waitFor(() => expect(FakeAudio.instances.length).toBe(1));
    const firstBeat = FakeAudio.instances[0];
    expect(firstBeat.paused).toBe(false);
    // "Keep teaching" is a post-lesson action; it must not let the student
    // skip ahead while the board is still being taught.
    expect(screen.queryByRole("button", { name: /Keep teaching/i })).not.toBeInTheDocument();
    await waitFor(
      () =>
        expect(
          synthesisTexts().filter((text) =>
            text.includes("Vertical motion decides the flight."),
          ),
        ).toHaveLength(1),
      { timeout: 8000 },
    );

    // While the tutor speaks, the following beats are synthesised ahead of
    // time so the voice can flow into them without a silence.
    await waitFor(
      () =>
        expect(
          synthesisTexts().some((text) => text.includes("Split the motion into two parts.")),
        ).toBe(true),
      { timeout: 8000 },
    );
    const callsBeforePause = mocks.synthesize.mock.calls.length;

    // Pause freezes the voice at its current word.
    fireEvent.click(screen.getByRole("button", { name: "Pause the lesson" }));
    firstBeat.currentTime = 2.5;
    await waitFor(() => expect(firstBeat.paused).toBe(true));

    // Continue picks up the same element and the same position; nothing is
    // re-synthesised, so there is no gap before the voice returns.
    fireEvent.click(await screen.findByRole("button", { name: "Continue the lesson" }));
    await waitFor(() => expect(firstBeat.paused).toBe(false));
    expect(firstBeat.currentTime).toBe(2.5);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(mocks.synthesize.mock.calls.length).toBe(callsBeforePause);

    // Finishing the beat moves the board on and the next voice is ready from
    // the buffer: the second step is synthesised exactly once in total.
    firstBeat.end();
    expect(
      await screen.findByText("Split the motion into two parts.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(FakeAudio.instances.length).toBe(2));
    expect(FakeAudio.instances[1].paused).toBe(false);
    expect(
      synthesisTexts().filter((text) => text.includes("Split the motion into two parts.")),
    ).toHaveLength(1);
  }, 30_000);

  it("writes the exact spoken script into the transcript and highlights each word as the voice moves", async () => {
    FakeReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Start a Physics lesson" }));

    expect(
      await screen.findByText(/Vertical motion decides the flight/, undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    const transcript = document.querySelector("[data-spoken-transcript]");
    expect(transcript).toBeTruthy();
    expect(transcript?.textContent).toContain(
      "Let's begin. The idea. Vertical motion decides the flight.",
    );
    // The separate <lesson> summary is no longer shown in live mode unless it
    // is what the voice actually speaks.
    expect(screen.queryByText(/Gravity only acts downwards/)).not.toBeInTheDocument();
    // Guided live lessons do not spoil later steps: only the step being taught
    // is readable, with a clear hint that more will unfold with the board.
    expect(transcript?.querySelectorAll("p")).toHaveLength(1);
    expect(transcript?.textContent).toContain("Step 1 of 3 · The idea");
    expect(transcript?.textContent).not.toContain("Split the motion into two parts.");
    expect(transcript?.textContent).toContain("2 more steps will appear here");

    await waitFor(() => expect(FakeAudio.instances.length).toBe(1));
    const firstBeat = FakeAudio.instances[0];
    await waitFor(() =>
      expect(
        document.querySelector('[data-narration-active="true"]')?.textContent,
      ).toBe("Let's"),
    );
    const firstWord = document.querySelector('[data-narration-active="true"]')?.textContent;

    firstBeat.currentTime = firstBeat.duration * 0.62;
    firstBeat.emit("timeupdate");
    await waitFor(() =>
      expect(
        document.querySelector('[data-narration-active="true"]')?.textContent,
      ).not.toBe(firstWord),
    );
    // While the voice is reading the board, the board word owns the highlight
    // and the transcript deliberately stays quiet.
    expect(document.querySelector('[data-narration-active="true"]')).toBeNull();
    expect(
      document.querySelector('[data-board-narration-active="true"]')?.textContent,
    ).toBe("motion");

    // Finishing the beat moves the highlight into the next step's paragraph.
    firstBeat.end();
    await waitFor(() => expect(FakeAudio.instances.length).toBe(2));
    const secondBeat = FakeAudio.instances[1];
    secondBeat.currentTime = secondBeat.duration * 0.5;
    secondBeat.emit("timeupdate");
    await waitFor(() => {
      const guided = document.querySelector("[data-spoken-transcript]");
      const paragraphs = guided?.querySelectorAll("p") ?? [];
      expect(paragraphs).toHaveLength(2);
      expect(paragraphs[1]?.querySelector('[data-narration-active="true"]')).toBeTruthy();
      expect(paragraphs[0]?.querySelector('[data-narration-active="true"]')).toBeNull();
      expect(guided?.textContent).toContain("Step 2 of 3 · Next");
      expect(guided?.textContent).not.toContain("The flight time is two seconds.");
      expect(guided?.textContent).toContain("two parts.");
      expect(guided?.textContent).toContain("1 more step will appear here");
    });
  }, 30_000);

  it("sends a call-style voice turn directly and keeps any typed draft", async () => {
    FakeReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Start a Physics lesson" }));

    expect(
      await screen.findByText("Vertical motion decides the flight.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(FakeAudio.instances.length).toBe(1));
    const firstBeat = FakeAudio.instances[0];
    await waitFor(() => expect(firstBeat.paused).toBe(false));

    const composer = screen.getByLabelText("Ask the whiteboard tutor");
    fireEvent.change(composer, { target: { value: "typed but not sent" } });

    fireEvent.click(screen.getByRole("button", { name: "Ask with your voice" }));
    expect(
      document.querySelector('[data-avatar-composer] [role="status"]'),
    ).toHaveTextContent(
      "Listening… speak naturally, then pause or tap the mic to send.",
    );
    expect(screen.queryByText(/Transcrib/i)).not.toBeInTheDocument();
    // Talking to the tutor pauses the lesson in place; it is not muted.
    await waitFor(() => expect(firstBeat.paused).toBe(true));
    expect(screen.getByRole("button", { name: "Continue the lesson" })).toBeInTheDocument();

    FakeSpeechRecognition.current?.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: "why does the path curve" } }],
    });
    expect(screen.queryByText(/why does the path curve/)).not.toBeInTheDocument();
    expect(mocks.streamChat).toHaveBeenCalledTimes(1);

    FakeReply();
    fireEvent.click(screen.getByRole("button", { name: "Send voice message" }));

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [, messages] = mocks.streamChat.mock.calls[1];
    const lastUser = (messages as Array<{ role: string; content?: string }>)
      .reverse()
      .find((message) => message.role === "user");
    expect(lastUser?.content).toBe("why does the path curve");
    expect(composer).toHaveValue("typed but not sent");
    // The composer releases its hold once the speech status returns to idle;
    // the old paused beat is not secretly resumed over the new turn.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ask with your voice" })).toBeInTheDocument(),
    );
    expect(firstBeat.paused).toBe(true);
  }, 30_000);

  it("rejects a cut-off reply without drawing a board, narrating or offering Keep teaching", async () => {
    mocks.streamChat.mockImplementationOnce(
      async (
        _system: string,
        _messages: unknown,
        callbacks: { onDelta: (text: string) => void; onDone: () => void },
      ) => {
        callbacks.onDelta(
          '<plan>{"title":"Projectiles","steps":["Idea"]}</plan>' +
            '<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"Note 1","body":"Half a thought."},{"kind":"step","label":"Next","body":"Cut off',
        );
        callbacks.onDone();
      },
    );
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Start a Physics lesson" }));

    expect(await screen.findByText(/reply was cut off/i)).toBeInTheDocument();
    expect(await screen.findByText("The board could not be drawn")).toBeInTheDocument();
    expect(screen.queryByText("Note 1")).not.toBeInTheDocument();
    expect(screen.queryByText("Keep teaching")).not.toBeInTheDocument();
    expect(mocks.synthesize).not.toHaveBeenCalled();
    expect(FakeAudio.instances).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: /try again|retry/i }).length).toBeGreaterThan(0);
  }, 30_000);
});
