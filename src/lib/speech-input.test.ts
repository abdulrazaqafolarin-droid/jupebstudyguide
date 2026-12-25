import { describe, expect, it, vi } from "vitest";
import {
  baseAudioMimeType,
  canUseRecorder,
  classifySpeechError,
  cleanTranscriptText,
  cleanVoiceErrorMessage,
  collectSpeechResult,
  hasSpeechSupport,
  preferredRecordingMimeType,
  recorderErrorMessage,
  speechLocaleForLanguage,
  speechRecognitionConstructor,
} from "./speech-input";

describe("speech input helpers", () => {
  it("collects final and interim transcripts and collapses noise", () => {
    expect(
      collectSpeechResult({
        results: [
          { isFinal: true, 0: { transcript: "  Newton's   first law " } },
          { isFinal: false, 0: { transcript: " stays in " } },
          { isFinal: true, 0: { transcript: "motion unless acted on." } },
        ],
      }),
    ).toEqual({
      finalText: "Newton's first law motion unless acted on.",
      interimText: "stays in",
    });
    expect(collectSpeechResult({ results: undefined })).toEqual({ finalText: "", interimText: "" });
  });

  it("classifies recoverable, permission and fallback recognition errors", () => {
    expect(classifySpeechError("aborted")).toEqual({ kind: "ignore", message: null });
    expect(classifySpeechError("no-speech").kind).toBe("ignore");
    expect(classifySpeechError("not-allowed")).toEqual({
      kind: "permission",
      message: expect.stringContaining("Microphone access is blocked"),
    });
    expect(classifySpeechError("network").kind).toBe("fallback");
    expect(classifySpeechError("service-not-allowed").kind).toBe("fallback");
    expect(classifySpeechError("language-not-supported").kind).toBe("fallback");
    expect(classifySpeechError("weird-error").kind).toBe("fallback");
  });

  it("maps microphone/recorder failures to actionable messages", () => {
    expect(recorderErrorMessage({ name: "NotAllowedError" })).toContain("Microphone access is blocked");
    expect(recorderErrorMessage({ name: "NotFoundError" })).toContain("No working microphone");
    expect(recorderErrorMessage({ name: "NotReadableError" })).toContain("busy or unavailable");
    expect(recorderErrorMessage({ name: "OtherError" })).toContain("couldn't start recording");
  });

  it("picks supported recording MIME types and strips codec parameters", () => {
    expect(preferredRecordingMimeType()).toBe("audio/webm");
    expect(preferredRecordingMimeType((mime) => mime === "audio/ogg;codecs=opus")).toBe(
      "audio/ogg;codecs=opus",
    );
    expect(
      preferredRecordingMimeType((mime) => {
        if (mime.startsWith("audio/webm")) throw new Error("no");
        return mime === "audio/mp4";
      }),
    ).toBe("audio/mp4");
    expect(preferredRecordingMimeType(() => false)).toBe("");
    expect(baseAudioMimeType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(baseAudioMimeType("")).toBe("audio/webm");
  });

  it("selects a locale for each lesson language and detects browser support", () => {
    expect(speechLocaleForLanguage("yo")).toBe("yo-NG");
    expect(speechLocaleForLanguage("ig")).toBe("ig-NG");
    expect(speechLocaleForLanguage("ha")).toBe("ha-NG");
    expect(speechLocaleForLanguage("fr")).toBe("fr-FR");
    expect(speechLocaleForLanguage("ar")).toBe("ar-SA");
    expect(speechLocaleForLanguage("en")).toBe("en-NG");
    expect(speechLocaleForLanguage(null)).toBe("en-NG");

    class FakeRecognition {}
    const fakeWindow = {
      SpeechRecognition: FakeRecognition,
      MediaRecorder: undefined,
    } as unknown as Window;
    expect(speechRecognitionConstructor(fakeWindow)).toBe(FakeRecognition);
    expect(hasSpeechSupport(fakeWindow)).toBe(true);
    expect(
      speechRecognitionConstructor({
        webkitSpeechRecognition: FakeRecognition,
      } as unknown as Window),
    ).toBe(FakeRecognition);
    expect(hasSpeechSupport({} as Window)).toBe(false);
    Object.defineProperty(window.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn() },
    });
    expect(canUseRecorder({ MediaRecorder: function FakeRecorder() {} } as unknown as Window)).toBe(
      true,
    );
  });

  it("cleans transcript quotes, whitespace and overlong server error text", () => {
    expect(cleanTranscriptText('  "  Hello   there.  "  ')).toBe("Hello there.");
    expect(cleanTranscriptText("  Hello   there.  ", 5)).toBe("Hello");
    expect(cleanTranscriptText(null)).toBe("");
    expect(cleanVoiceErrorMessage(new Error("Voice transcription needs a connection."))).toBe(
      "Voice transcription needs a connection.",
    );
    expect(cleanVoiceErrorMessage(new Error("Failed to fetch"))).toContain("couldn't transcribe");
    expect(cleanVoiceErrorMessage(new Error("x".repeat(300)))).toContain("couldn't transcribe");
  });
});
