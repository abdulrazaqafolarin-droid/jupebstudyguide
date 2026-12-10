import { describe, expect, it } from "vitest";
import {
  buildSourceExcerpt,
  describeSource,
  extractDocxXmlText,
  selectSourceContext,
} from "./lesson-materials";
import type { SourceMaterial } from "./whiteboard-tutor";

function source(overrides: Partial<SourceMaterial> = {}): SourceMaterial {
  return {
    id: "src-1",
    name: "physics-notes.pdf",
    kind: "pdf",
    mimeType: "application/pdf",
    size: 1_000,
    pages: 4,
    charCount: 400,
    excerpt: "excerpt",
    text: "[Page 1]\nProjectile motion splits into horizontal and vertical parts.\n\n[Page 2]\nThe vertical velocity changes because gravity acts downwards.",
    createdAt: 1,
    ...overrides,
  };
}

describe("lesson materials", () => {
  it("extracts readable text from WordprocessingML", () => {
    const xml =
      "<w:document><w:body><w:p><w:r><w:t>Newton&amp;s second law</w:t></w:r><w:br/><w:r><w:t>F = ma</w:t></w:r></w:p><w:p><w:r><w:t>Check units.</w:t></w:r></w:p></w:body></w:document>";
    const text = extractDocxXmlText(xml);
    expect(text).toContain("Newton&s second law");
    expect(text).toContain("F = ma");
    expect(text).toContain("Check units.");
    expect(text).not.toContain("<w:");
  });

  it("builds a readable excerpt without page markers", () => {
    const excerpt = buildSourceExcerpt("[Page 1]\nA   short note about waves.\n\n[Page 2]\nMore.");
    expect(excerpt).toBe("A short note about waves. More.");
    expect(excerpt).not.toContain("[Page");
  });

  it("selects relevant passages and labels their page", () => {
    const context = selectSourceContext([source()], "why does vertical velocity change", 4_000);
    expect(context).toContain("[Source: physics-notes.pdf, page 2]");
    expect(context).toContain("gravity acts downwards");
    expect(context).toContain("[Source: physics-notes.pdf, page 1]");
  });

  it("stays empty with no sources and honours the character budget", () => {
    expect(selectSourceContext([], "anything")).toBe("");
    const long = source({ text: `[Page 1]\n${"word ".repeat(2_000)}` });
    const context = selectSourceContext([long], "word", 2_000);
    expect(context.length).toBeGreaterThan(0);
    expect(context.length).toBeLessThan(long.text.length);
    expect(context.length).toBeLessThanOrEqual(1_300);
  });

  it("describes a source for the drawer", () => {
    expect(describeSource(source())).toContain("PDF");
    expect(describeSource(source())).toContain("4 pages");
    expect(describeSource(source({ truncated: true }))).toContain("trimmed");
  });
});
