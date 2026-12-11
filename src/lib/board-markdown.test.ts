import { describe, expect, it } from "vitest";
import {
  blocksPlainText,
  inlinePlainText,
  parseBoardInline,
  parseBoardMarkdown,
} from "./board-markdown";

describe("board markdown", () => {
  it("parses emphasis, maths, code and annotation tags", () => {
    const tokens = parseBoardInline(
      "**Force** is $F = ma$ and [circle:the key] plus [mark=#ffcc00:remember] and `v = u + at`.",
    );
    expect(tokens.some((token) => token.type === "strong")).toBe(true);
    expect(tokens.some((token) => token.type === "math" && token.latex === "F = ma")).toBe(true);
    expect(tokens.some((token) => token.type === "circle")).toBe(true);
    expect(tokens.some((token) => token.type === "mark")).toBe(true);
    expect(tokens.some((token) => token.type === "code")).toBe(true);
  });

  it("keeps unclosed delimiters literal while streaming", () => {
    expect(inlinePlainText(parseBoardInline("A **half written note"))).toBe("A **half written note");
    expect(inlinePlainText(parseBoardInline("$x + 1"))).toBe("$x + 1");
  });

  it("parses headings, lists, tables and display maths", () => {
    const blocks = parseBoardMarkdown(
      "## Recap\n- first\n- second\n\n| Name | Value |\n| --- | --- |\n| mass | 2 kg |\n\n$$F = ma$$",
    );
    expect(blocks[0].type).toBe("heading");
    expect(blocks.some((block) => block.type === "list")).toBe(true);
    expect(blocks.some((block) => block.type === "table")).toBe(true);
    expect(blocks.some((block) => block.type === "math")).toBe(true);
    expect(blocksPlainText(blocks)).toContain("mass 2 kg");
  });

  it("never treats raw HTML as markup", () => {
    const tokens = parseBoardInline("<script>alert(1)</script>");
    expect(inlinePlainText(tokens)).toBe("<script>alert(1)</script>");
  });
});
