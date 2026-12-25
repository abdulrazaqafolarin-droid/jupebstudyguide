import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
    },
  },
}));

import { transcribeAudio, transcribeSpeechAudio } from "./speech-transcription";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.test");
  fetchMock.mockReset();
  mocks.getSession.mockReset();
  mocks.getSession.mockResolvedValue({ data: { session: { access_token: "token-123" } } });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("authenticated speech transcription client", () => {
  it("posts audio to the chat-proxy transcribe action with auth and course metadata", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ text: '  "  Hello   class. " ' }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      transcribeAudio("aGVsbG8=", "audio/webm;codecs=opus", {
        examProgramId: "jamb",
        language: "yo",
      }),
    ).resolves.toBe("Hello class.");

    expect(mocks.getSession).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://project.example.test/functions/v1/chat-proxy");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer token-123",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      action: "transcribe",
      audioBase64: "aGVsbG8=",
      mimeType: "audio/webm;codecs=opus",
      examProgramId: "jamb",
      language: "yo",
    });
  });

  it("defaults the exam programme to JUPEB and omits an empty language hint", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Explain gravity" }), { status: 200 }),
    );
    await transcribeAudio("aGk=", "audio/webm");
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.examProgramId).toBe("jupeb");
    expect(body.language).toBeUndefined();
  });

  it("rejects empty audio and oversized clips before network access", async () => {
    await expect(transcribeAudio("", "audio/webm")).rejects.toThrow("No audio was recorded");
    await expect(
      transcribeAudio("a".repeat(9_000_001), "audio/webm"),
    ).rejects.toThrow("too long");
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires a signed-in session", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null } });
    await expect(transcribeAudio("aGk=", "audio/webm")).rejects.toThrow("Sign in again");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps HTTP failures to honest actionable messages", async () => {
    const cases: Array<[number, string, RegExp]> = [
      [401, '{"error":"Unauthorized"}', /Sign in again/],
      [403, '{"error":"Forbidden"}', /Sign in again/],
      [413, '{"error":"Audio too large"}', /too long/],
      [400, '{"error":"Unsupported audio format"}', /audio format/],
      [422, '{"error":"No words found"}', /make out any words/],
      [429, '{"error":"Daily voice limit reached"}', /Daily voice limit reached/],
      [500, '{"error":"Provider down"}', /unavailable right now/],
      [502, "not json", /unavailable right now/],
    ];
    for (const [status, body, expected] of cases) {
      fetchMock.mockResolvedValueOnce(new Response(body, { status }));
      await expect(transcribeAudio("aGk=", "audio/webm")).rejects.toThrow(expected);
    }
  });

  it("reports network and empty-response failures cleanly", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(transcribeAudio("aGk=", "audio/webm")).rejects.toThrow(
      "Voice transcription needs a connection",
    );

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ text: "   " }), { status: 200 }));
    await expect(transcribeAudio("aGk=", "audio/webm")).rejects.toThrow(
      "couldn't make out any words",
    );
  });

  it("encodes a recorded Blob as base64 and enforces the 6 MB clip limit", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Recorded words" }), { status: 200 }),
    );
    const blob = new Blob(["hi"], { type: "audio/webm" });
    await expect(transcribeSpeechAudio(blob, "audio/webm")).resolves.toBe("Recorded words");
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.audioBase64).toBe("aGk=");

    const empty = { size: 0, arrayBuffer: async () => new ArrayBuffer(0) } as Blob;
    await expect(transcribeSpeechAudio(empty, "audio/webm")).rejects.toThrow(
      "No audio was recorded",
    );
    const tooLarge = {
      size: 6 * 1024 * 1024 + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as Blob;
    await expect(transcribeSpeechAudio(tooLarge, "audio/webm")).rejects.toThrow("too long");
  });
});
