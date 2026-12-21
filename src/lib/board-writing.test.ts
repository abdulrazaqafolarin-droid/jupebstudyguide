import { describe, expect, it } from "vitest";
import {
  captionIndexAtProgress,
  captionIndexForChunks,
  countGraphemes,
  monotonicProgress,
  revealText,
  splitCaptionChunks,
  splitGraphemes,
  writingDurationMs,
} from "./board-writing";

describe("board writing", () => {
  it("counts graphemes without splitting emoji", () => {
    expect(countGraphemes("A👍🏽B")).toBe(3);
    expect(splitGraphemes("A👍🏽B").join("")).toBe("A👍🏽B");
  });

  it("clamps writing duration between 700ms and 8s", () => {
    expect(writingDurationMs("")).toBe(700);
    expect(writingDurationMs("x".repeat(10_000))).toBe(8_000);
    expect(writingDurationMs("x".repeat(20))).toBe(1_160);
  });

  it("reveals a prefix and never moves backwards", () => {
    expect(revealText("abcdef", 0)).toBe("");
    expect(revealText("abcdef", 0.5)).toBe("abc");
    expect(revealText("abcdef", 1)).toBe("abcdef");
    expect(monotonicProgress(0.7, 0.2)).toBe(0.7);
  });

  it("splits captions and follows playback progress", () => {
    const chunks = splitCaptionChunks("First sentence. Second sentence is longer.");
    expect(chunks).toHaveLength(2);
    expect(captionIndexAtProgress(0, chunks.length)).toBe(0);
    expect(captionIndexAtProgress(0.9, chunks.length)).toBe(1);
    expect(captionIndexAtProgress(1, chunks.length)).toBe(1);
  });

  it("weights caption progress by chunk length so long sentences stay up longer", () => {
    const chunks = ["Short.", "This second caption is much longer than the first one."];
    expect(captionIndexForChunks(0, chunks)).toBe(0);
    expect(captionIndexForChunks(0.05, chunks)).toBe(0);
    expect(captionIndexForChunks(0.3, chunks)).toBe(1);
    expect(captionIndexForChunks(1, chunks)).toBe(1);
    expect(captionIndexForChunks(0.5, [])).toBe(-1);
  });
});
