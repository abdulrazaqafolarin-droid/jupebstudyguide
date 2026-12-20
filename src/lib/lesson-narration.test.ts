import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildStepNarration,
  narrationTextFromLesson,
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

  it("strips markdown so the tutor does not read formatting", () => {
    const text = narrationTextFromLesson(
      "## Newton's law\n- **Force** equals mass times acceleration.\n\n$F = ma$",
    );
    expect(text).toBe("Newton's law Force equals mass times acceleration. F = ma");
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
