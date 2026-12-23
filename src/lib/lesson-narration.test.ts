import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildStepNarration,
  captionTextFromNarration,
  narrationTextFromLesson,
  speakableMath,
  synthesizeNarrationAudio,
  synthesizeNarrationWithRetry,
} from "./lesson-narration";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: mocks.getSession } },
}));

function jsonErrorResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("lesson narration helpers", () => {
  it("builds an excited opener for the first step", () => {
    const text = buildStepNarration(
      { kind: "concept", label: "The idea", body: "Keep velocity constant." },
      0,
      3,
    );
    expect(text.startsWith("Let's begin. [excited] The idea.")).toBe(true);
    expect(text).toContain("Keep velocity constant.");
  });

  it("builds a plain closer for the final step", () => {
    const text = buildStepNarration(
      { kind: "answer", label: "Answer", body: "v = 12 m/s" },
      2,
      3,
    );
    expect(text.startsWith("And that's the lesson.")).toBe(true);
  });

  it("strips delivery directions from visible captions only", () => {
    expect(captionTextFromNarration("Let's begin. [excited] The idea.")).toBe(
      "Let's begin. The idea.",
    );
    expect(captionTextFromNarration("[slow whisper] Watch closely.")).toBe(
      "Watch closely.",
    );
    expect(captionTextFromNarration("Solve for [x] here.")).toBe("Solve for [x] here.");
  });

  it("strips markdown so the tutor does not read formatting", () => {
    const text = narrationTextFromLesson(
      "## Newton's law\n- **Force** equals mass times acceleration.\n\n$F = ma$",
    );
    expect(text).toBe("Newton's law Force equals mass times acceleration. F = ma");
  });

  it("speaks LaTeX as words instead of reading commands", () => {
    expect(speakableMath("\\frac{1}{2}at^2")).toContain("1 over 2");
    expect(speakableMath("\\frac{1}{2}at^2")).toContain("squared");
    expect(speakableMath("\\sqrt{x^2 + y^2}")).toContain("square root of");
    expect(speakableMath("v \\times t \\div 2")).toContain("times");
    expect(speakableMath("\\theta \\leq 90^\\circ")).toContain("theta");
    expect(speakableMath("\\theta \\leq 90^\\circ")).toContain("less than or equal to");
    const spoken = narrationTextFromLesson("Use $\\frac{1}{2}at^2$ for distance.");
    expect(spoken).toContain("1 over 2");
    expect(spoken).toContain("squared");
    expect(spoken).not.toContain("\\frac");
    expect(speakableMath("\\vec{v} = \\hat{i} + 2\\hat{j}")).toContain("vector v");
    expect(speakableMath("\\vec{v} = \\hat{i} + 2\\hat{j}")).toContain("hat");
    expect(speakableMath("F \\propto m \\quad \\therefore a = F/m")).toContain("proportional to");
    expect(speakableMath("F \\propto m \\quad \\therefore a = F/m")).toContain("therefore");
    expect(speakableMath("\\sin^2\\theta + \\cos^2\\theta = 1")).toContain("sine");
  });

  it("prefers the model-written speak line and skips the generic closer", () => {
    const text = buildStepNarration(
      {
        kind: "answer",
        label: "Answer",
        body: "Time is 2.0 s",
        speak: "So the time of flight is two seconds. What if the speed doubled?",
      },
      2,
      3,
    );
    expect(text.startsWith("And that's the lesson.")).toBe(false);
    expect(text).toContain("[excited] Answer.");
    expect(text).toContain("So the time of flight is two seconds.");
    expect(text).toContain("What if the speed doubled?");
  });

  it("puts the visual cue before the spoken reasoning", () => {
    const text = buildStepNarration(
      {
        kind: "concept",
        label: "Graph",
        body: "Velocity rises linearly",
        speak: "Look how the velocity climbs steadily.",
        visual: { kind: "graph", functions: [] },
      },
      0,
      3,
    );
    expect(text).toContain("Let's begin.");
    expect(text.indexOf("The graph is on the board.")).toBeLessThan(
      text.indexOf("Look how the velocity climbs steadily."),
    );

    const interactive = buildStepNarration(
      {
        kind: "step",
        label: "Try it",
        body: "Change the voltage.",
        speak: "Watch the current respond.",
        visual: { kind: "interactive", controls: [], readouts: [] },
      },
      1,
      3,
    );
    expect(interactive).toContain("Try the simulation on the board.");
    expect(interactive.indexOf("Try the simulation on the board.")).toBeLessThan(
      interactive.indexOf("Watch the current respond."),
    );

    const table = buildStepNarration(
      {
        kind: "step",
        label: "Compare",
        body: "Series and parallel.",
        speak: "Notice the difference.",
        visual: { kind: "table", headers: ["Case"], rows: [] },
      },
      1,
      3,
    );
    expect(table).toContain("The table on the board compares them.");
  });
});

describe("synthesizeNarration", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    mocks.getSession.mockReset();
  });

  it("fails fast on a permanent 401 without retrying", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      jsonErrorResponse(401, JSON.stringify({ error: "Session expired" })),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(synthesizeNarrationWithRetry({ text: "Hello" })).rejects.toThrow("Session expired");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry when the device cannot read the audio body", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const unreadable = {
      ok: true,
      status: 200,
      blob: vi.fn().mockRejectedValue(new Error("blob out of memory")),
    } as unknown as Response;
    const fetchMock = vi.fn().mockResolvedValue(unreadable);
    vi.stubGlobal("fetch", fetchMock);

    await expect(synthesizeNarrationWithRetry({ text: "Hello" })).rejects.toThrow(
      "could not be read",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a transient 429 and returns the next successful audio blob", async () => {
    vi.useFakeTimers();
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonErrorResponse(429, JSON.stringify({ error: "Busy" })))
      .mockResolvedValueOnce(new Response(new Blob(["audio"], { type: "audio/mpeg" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const pending = synthesizeNarrationWithRetry({ text: "Hello" });
    await vi.advanceTimersByTimeAsync(900);
    const audio = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(audio.size).toBeGreaterThan(0);
  });

  it("uses a 35s timeout so a valid server-side fallback can finish", async () => {
    vi.useFakeTimers();
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    let aborted = false;
    const fetchMock = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("aborted", "AbortError"));
      }, { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);

    const pending = synthesizeNarrationAudio({ text: "Hello" });
    const expectation = expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(34_999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expectation;
    expect(aborted).toBe(true);
  });

  it("aborts a retry backoff immediately when the caller cancels", async () => {
    vi.useFakeTimers();
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      jsonErrorResponse(503, JSON.stringify({ error: "Temporarily unavailable" })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    const pending = synthesizeNarrationWithRetry({ text: "Hello", signal: controller.signal });
    const expectation = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    await expectation;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
