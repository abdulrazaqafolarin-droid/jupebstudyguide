import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  speechSync: {
    prepared: [] as Blob[],
    attached: [] as Array<{ audio: unknown; blob: unknown }>,
    detached: [] as unknown[],
  },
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
vi.mock("@/lib/speech-audio-sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/speech-audio-sync")>();
  return {
    ...actual,
    prepareSpeechEnvelope: (blob: Blob) => {
      mocks.speechSync.prepared.push(blob);
      return actual.prepareSpeechEnvelope(blob);
    },
    attachSpeechPlayback: (audio: HTMLAudioElement, source: unknown) => {
      mocks.speechSync.attached.push({ audio, blob: source });
      return actual.attachSpeechPlayback(audio, source as never);
    },
    detachSpeechPlayback: (audio: HTMLAudioElement) => {
      mocks.speechSync.detached.push(audio);
      return actual.detachSpeechPlayback(audio);
    },
  };
});

import WhiteboardTutorPage from "./WhiteboardTutorPage";
import {
  MAX_NARRATION_SPEECH_CHUNK_CHARS,
  splitNarrationSpeechChunks,
} from "@/lib/lesson-narration";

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

async function startSubjectLesson(label: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `${label} syllabus and past questions` }),
  );
  fireEvent.click(await screen.findByRole("button", { name: `Start ${label} lesson` }));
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
    mocks.speechSync.prepared.length = 0;
    mocks.speechSync.attached.length = 0;
    mocks.speechSync.detached.length = 0;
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
    await startSubjectLesson("Physics");

    expect(
      await screen.findByText("Vertical motion decides the flight.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();

    // The tutor's voice for the first beat is already playing, and the opening
    // beat is synthesised once even though the prefetch effect runs too.
    await waitFor(() => expect(FakeAudio.instances.length).toBe(1));
    const firstBeat = FakeAudio.instances[0];
    expect(firstBeat.paused).toBe(false);
    // The voice waveform is decoded for lip sync and attached to the audio
    // element the student actually hears.
    await waitFor(() => {
      const attached = mocks.speechSync.attached.find((entry) => entry.audio === firstBeat);
      expect(attached?.blob).toBeInstanceOf(Blob);
      expect(mocks.speechSync.prepared).toContain(attached?.blob);
    });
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
    expect(mocks.speechSync.detached).toContain(firstBeat);
    await waitFor(() => {
      const secondAttached = mocks.speechSync.attached.find(
        (entry) => entry.audio === FakeAudio.instances[1],
      );
      expect(secondAttached?.blob).toBeInstanceOf(Blob);
    });
    expect(
      synthesisTexts().filter((text) => text.includes("Split the motion into two parts.")),
    ).toHaveLength(1);
  }, 30_000);

  it("speaks long lesson answers in bounded chunks, prefetching the next chunk", async () => {
    const longLesson = [
      "Velocity is displacement divided by time and its SI unit is metres per second, so always state the direction when solving a motion question.",
      "Acceleration is the rate at which velocity changes with time and its SI unit is metres per second squared, so divide the change by the time interval.",
      "For uniform acceleration, use the equations of motion after listing the known quantities and choosing a positive direction carefully.",
      "Always check that the final answer has the correct unit and a sensible size before moving on to the next part of the question.",
      "Finally, write the working in clear steps so an examiner can follow your reasoning and award every available mark.",
    ].join(" ");
    const reply =
      '<board>{"title":"Long answer","steps":[{"kind":"concept","label":"Idea","body":"Motion basics."}]}</board>' +
      `<lesson>${longLesson}</lesson>`;
    mocks.streamChat.mockImplementationOnce(
      async (
        _system: string,
        _messages: unknown,
        callbacks: { onDelta: (text: string) => void; onDone: () => void },
      ) => {
        callbacks.onDelta(reply);
        callbacks.onDone();
      },
    );
    render(<WhiteboardTutorPage />);
    await startSubjectLesson("Physics");

    const expectedChunks = splitNarrationSpeechChunks(longLesson);
    expect(expectedChunks.length).toBeGreaterThan(2);
    expect(
      expectedChunks.every((text) => text.length <= MAX_NARRATION_SPEECH_CHUNK_CHARS),
    ).toBe(true);

    await waitFor(() => expect(FakeAudio.instances.length).toBe(1), { timeout: 8000 });
    for (let index = 0; index < expectedChunks.length; index += 1) {
      await waitFor(() => expect(FakeAudio.instances.length).toBe(index + 1));
      const current = FakeAudio.instances[index];
      expect(current.paused).toBe(false);
      if (index + 1 < expectedChunks.length) {
        // The next chunk is requested while this one is still playing, but
        // its audio element does not start until this chunk actually ends.
        await waitFor(() =>
          expect(mocks.synthesize.mock.calls.length).toBeGreaterThanOrEqual(index + 2),
        );
        expect(FakeAudio.instances).toHaveLength(index + 1);
        expect(current.src).toBeTruthy();
      }
      current.end();
    }

    await waitFor(() => expect(synthesisTexts()).toEqual(expectedChunks));
    expect(FakeAudio.instances).toHaveLength(expectedChunks.length);
  }, 30_000);

  it("writes the exact spoken script into the transcript and highlights each word as the voice moves", async () => {
    FakeReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    await startSubjectLesson("Physics");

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

  it("sends continuous call-mode voice turns directly and keeps any typed draft", async () => {
    FakeReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    await startSubjectLesson("Physics");

    expect(
      await screen.findByText("Vertical motion decides the flight.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(FakeAudio.instances.length).toBe(1));
    const firstBeat = FakeAudio.instances[0];
    await waitFor(() => expect(firstBeat.paused).toBe(false));

    const composer = screen.getByLabelText("Ask the whiteboard tutor");
    fireEvent.change(composer, { target: { value: "typed but not sent" } });

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    expect(
      document.querySelector('[data-avatar-composer] [role="status"]'),
    ).toHaveTextContent("Voice call · Listening");
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
    expect(screen.queryByText(/Transcrib/i)).not.toBeInTheDocument();
    // Talking / the call listening holds the lesson in place; it is not muted.
    await waitFor(() => expect(firstBeat.paused).toBe(true));
    expect(screen.getByRole("button", { name: "Continue the lesson" })).toBeInTheDocument();

    // Final recognition result stays pending until browser end-of-speech —
    // no Send tap is needed, and nothing is submitted while still talking.
    await act(async () => {
      FakeSpeechRecognition.current?.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: "why does the path curve" } }],
      });
    });
    expect(mocks.streamChat).toHaveBeenCalledTimes(1);
    expect(composer).toHaveValue("typed but not sent");

    FakeReply();
    await act(async () => {
      FakeSpeechRecognition.current?.stop();
    });
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [, messages] = mocks.streamChat.mock.calls[1];
    const lastUser = (messages as Array<{ role: string; content?: string }>)
      .reverse()
      .find((message) => message.role === "user");
    expect(lastUser?.content).toBe("why does the path curve");
    expect(composer).toHaveValue("typed but not sent");
    // The interrupted beat is detached from the lip-sync bus and never
    // secretly resumed over the fresh turn; the call UI stays live.
    await waitFor(() => expect(mocks.speechSync.detached).toContain(firstBeat));
    expect(firstBeat.paused).toBe(true);
    expect(screen.getByRole("button", { name: "End voice call" })).toBeInTheDocument();
  }, 30_000);

  it("streams call speech sentence by sentence while the board is still arriving", async () => {
    FakeReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    await startSubjectLesson("Physics");
    expect(
      await screen.findByText("Vertical motion decides the flight.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(FakeAudio.instances.length).toBeGreaterThan(0));
    await waitFor(() => expect(FakeAudio.instances[0].paused).toBe(false));

    let callbacks:
      | { onDelta: (text: string) => void; onDone: () => void; onError: (message: string) => void }
      | null = null;
    let resolveCall: (() => void) | null = null;
    mocks.streamChat.mockImplementationOnce(
      async (
        _system: string,
        _messages: unknown,
        captured: {
          onDelta: (text: string) => void;
          onDone: () => void;
          onError: (message: string) => void;
        },
      ) => {
        callbacks = captured;
        await new Promise<void>((resolve) => {
          resolveCall = resolve;
        });
      },
    );

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    await act(async () => {
      FakeSpeechRecognition.current?.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: "explain voltage" } }],
      });
    });
    await act(async () => {
      FakeSpeechRecognition.current?.stop();
    });
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    expect(mocks.streamChat.mock.calls[1][9]).toBe("whiteboard_call");
    await waitFor(() => expect(callbacks).not.toBeNull());

    // First sentence completes before the lesson closes or any board JSON arrives.
    act(() => callbacks?.onDelta("<lesson>Voltage is electric push. It makes "));
    await waitFor(() =>
      expect(synthesisTexts().filter((text) => text === "Voltage is electric push.")).toHaveLength(1),
    );
    expect(synthesisTexts().some((text) => text.includes("It makes charges move"))).toBe(false);
    const callAudio = FakeAudio.instances[FakeAudio.instances.length - 1];
    await waitFor(() => expect(callAudio.paused).toBe(false));
    const beforeSecondAudio = FakeAudio.instances.length;

    // Closing </lesson> releases the final sentence while <board> is still pending.
    act(() => callbacks?.onDelta("charges move.</lesson>"));
    await waitFor(() =>
      expect(synthesisTexts().filter((text) => text === "It makes charges move.")).toHaveLength(1),
    );
    expect(FakeAudio.instances.length).toBe(beforeSecondAudio);

    act(() => callbacks?.onDelta('<board>{"keep":true}</board>'));
    act(() => callbacks?.onDone());
    resolveCall?.();

    // The next queued sentence starts only after the first audio ends, and the
    // finished turn never replays the lesson as one extra narration beat.
    act(() => callAudio.end());
    await waitFor(() => expect(FakeAudio.instances.length).toBeGreaterThan(beforeSecondAudio));
    const secondAudio = FakeAudio.instances[FakeAudio.instances.length - 1];
    await waitFor(() => expect(secondAudio.paused).toBe(false));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    const texts = synthesisTexts();
    expect(texts.filter((text) => text === "Voltage is electric push.")).toHaveLength(1);
    expect(texts.filter((text) => text === "It makes charges move.")).toHaveLength(1);
    expect(texts.some((text) => text.includes("Voltage is electric push. It makes"))).toBe(false);
  }, 30_000);

  it("hands a live call turn over to the new board step and stops call speech", async () => {
    FakeReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    await startSubjectLesson("Physics");
    expect(
      await screen.findByText("Vertical motion decides the flight.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(FakeAudio.instances.length).toBeGreaterThan(0));
    await waitFor(() => expect(FakeAudio.instances[0].paused).toBe(false));

    let callbacks:
      | { onDelta: (text: string) => void; onDone: () => void; onError: (message: string) => void }
      | null = null;
    let resolveCall: (() => void) | null = null;
    mocks.streamChat.mockImplementationOnce(
      async (
        _system: string,
        _messages: unknown,
        captured: {
          onDelta: (text: string) => void;
          onDone: () => void;
          onError: (message: string) => void;
        },
      ) => {
        callbacks = captured;
        await new Promise<void>((resolve) => {
          resolveCall = resolve;
        });
      },
    );

    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    await act(async () => {
      FakeSpeechRecognition.current?.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: "add a step about charge" } }],
      });
    });
    await act(async () => {
      FakeSpeechRecognition.current?.stop();
    });
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(callbacks).not.toBeNull());

    act(() =>
      callbacks?.onDelta("<lesson>Voltage is electric push. It makes charges move.</lesson>"),
    );
    await waitFor(() =>
      expect(synthesisTexts().filter((text) => text === "Voltage is electric push.")).toHaveLength(1),
    );
    const callAudio = FakeAudio.instances[FakeAudio.instances.length - 1];
    await waitFor(() => expect(callAudio.paused).toBe(false));

    act(() =>
      callbacks?.onDelta(
        '<board>{"append":true,"steps":[{"kind":"concept","label":"Charge idea","body":"Fresh board step about charge."}]}</board>',
      ),
    );
    act(() => callbacks?.onDone());
    resolveCall?.();

    expect(await screen.findByText("Fresh board step about charge.", undefined, { timeout: 8000 })).toBeInTheDocument();
    await waitFor(() => expect(callAudio.paused).toBe(true));
    await waitFor(() =>
      expect(
        synthesisTexts().some((text) => text.includes("Fresh board step about charge.")),
      ).toBe(true),
    );
  }, 30_000);

  it("salvages a complete live board when only the final closing tag was lost", async () => {
    mocks.streamChat.mockImplementationOnce(
      async (
        _system: string,
        _messages: unknown,
        callbacks: { onDelta: (text: string) => void; onDone: () => void },
      ) => {
        callbacks.onDelta(LIVE_REPLY.replace("</lesson>", ""));
        callbacks.onDone();
      },
    );
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    await startSubjectLesson("Physics");

    expect(
      await screen.findByText("Vertical motion decides the flight.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(mocks.streamChat).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/reply was cut off/i)).not.toBeInTheDocument();
  }, 30_000);

  it("rejects a reply that stays cut off after one silent retry", async () => {
    mocks.streamChat.mockImplementation(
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
    await startSubjectLesson("Physics");

    expect(await screen.findByText(/reply was cut off/i)).toBeInTheDocument();
    expect(mocks.streamChat).toHaveBeenCalledTimes(2);
    expect(String(mocks.streamChat.mock.calls[1][0])).toContain("RETRY:");
    expect(await screen.findByText("The board could not be drawn")).toBeInTheDocument();
    expect(screen.queryByText("Note 1")).not.toBeInTheDocument();
    expect(screen.queryByText("Keep teaching")).not.toBeInTheDocument();
    expect(mocks.synthesize).not.toHaveBeenCalled();
    expect(FakeAudio.instances).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: /try again|retry/i }).length).toBeGreaterThan(0);
  }, 30_000);

  it("silently retries a cut-off live reply once and clears the partial draft", async () => {
    mocks.streamChat
      .mockImplementationOnce(
        async (
          _system: string,
          _messages: unknown,
          callbacks: { onDelta: (text: string) => void; onDone: () => void },
        ) => {
          callbacks.onDelta(
            '<plan>{"title":"Wrong draft","steps":["Wrong draft"]}</plan>' +
              '<board>{"title":"Wrong draft","steps":[{"kind":"concept","label":"Wrong draft","body":"Wrong draft should not stay."}]}</board>' +
              "<lesson>Cut off mid",
          );
          callbacks.onDone();
        },
      )
      .mockImplementationOnce(
        async (
          _system: string,
          _messages: unknown,
          callbacks: { onDelta: (text: string) => void; onDone: () => void },
        ) => {
          callbacks.onDelta(LIVE_REPLY);
          callbacks.onDone();
        },
      );
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    await startSubjectLesson("Physics");

    expect(
      await screen.findByText("Vertical motion decides the flight.", undefined, { timeout: 15000 }),
    ).toBeInTheDocument();
    expect(mocks.streamChat).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Wrong draft should not stay.")).not.toBeInTheDocument();
    expect(screen.queryByText(/reply was cut off/i)).not.toBeInTheDocument();
  }, 30_000);
});
