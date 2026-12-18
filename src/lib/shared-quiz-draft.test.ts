import { describe, expect, it } from "vitest";
import {
  SHARED_QUIZ_DRAFT_PREFIX,
  clearSharedQuizDraft,
  filterSharedQuizDraft,
  readSharedQuizDraft,
  writeSharedQuizDraft,
} from "./shared-quiz-draft";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

const questions = [
  { sequence: 1, options: [{ label: "A" }, { label: "B" }] },
  { sequence: 2, options: [{ label: "A" }, { label: "B" }] },
];

describe("shared quiz draft persistence", () => {
  it("keeps only valid sequence and option pairs", () => {
    const storage = memoryStorage();
    writeSharedQuizDraft("attempt-1", {
      "1": "a",
      "2": "not-a-label",
      999: "b",
      "0": "c",
      "3.5": "d",
    }, storage);
    expect(readSharedQuizDraft("attempt-1", storage)).toEqual({ "1": "A" });
  });

  it("clears the stored draft when all answers are removed", () => {
    const storage = memoryStorage();
    writeSharedQuizDraft("attempt-2", { "1": "A" }, storage);
    expect(storage.getItem(`${SHARED_QUIZ_DRAFT_PREFIX}attempt-2`)).toBeTruthy();
    writeSharedQuizDraft("attempt-2", {}, storage);
    expect(storage.getItem(`${SHARED_QUIZ_DRAFT_PREFIX}attempt-2`)).toBeNull();
  });

  it("filters stale or mismatched options against the loaded questions", () => {
    expect(filterSharedQuizDraft({ "1": "A", "2": "C", "3": "B" }, questions)).toEqual({
      "1": "A",
    });
  });

  it("ignores malformed payloads and returns an empty draft", () => {
    const storage = memoryStorage();
    storage.setItem(`${SHARED_QUIZ_DRAFT_PREFIX}attempt-3`, "{not json");
    expect(readSharedQuizDraft("attempt-3", storage)).toEqual({});
    storage.setItem(`${SHARED_QUIZ_DRAFT_PREFIX}attempt-3`, JSON.stringify({ version: 2, answers: { 1: "A" } }));
    expect(readSharedQuizDraft("attempt-3", storage)).toEqual({});
  });

  it("clears a saved draft explicitly", () => {
    const storage = memoryStorage();
    writeSharedQuizDraft("attempt-4", { "1": "B" }, storage);
    clearSharedQuizDraft("attempt-4", storage);
    expect(readSharedQuizDraft("attempt-4", storage)).toEqual({});
  });
});
