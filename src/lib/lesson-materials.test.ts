import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  MAX_TUTOR_PDF_BYTES,
  MAX_TUTOR_PDF_PAGES,
  buildSourceExcerpt,
  createPdfSourceMaterial,
  describeSource,
  extractDocxXmlText,
  preparePdfForTutor,
  selectSourceContext,
} from "./lesson-materials";
import type { SourceMaterial } from "./whiteboard-tutor";

async function makePdf(pages: number, name = "projectile-notes.pdf"): Promise<File> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
    const page = document.addPage();
    page.drawText(`Page ${pageNumber}: projectile motion notes`, {
      x: 40,
      y: 720,
      size: 12,
      font,
    });
  }
  const bytes = await document.save();
  return new File([bytes as BlobPart], name, { type: "application/pdf" });
}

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

  it("prepares a normal PDF for the tutor without changing its pages", async () => {
    const file = await makePdf(4, "notes for physics.pdf");
    const prepared = await preparePdfForTutor(file);
    expect(prepared.pageCount).toBe(4);
    expect(prepared.originalPageCount).toBe(4);
    expect(prepared.trimmed).toBe(false);
    expect(prepared.file.name).toBe("notes for physics.pdf");
    expect(prepared.base64.length).toBeGreaterThan(100);
  });

  it("keeps only the first 20 PDF pages, like the tutor upload limit", async () => {
    const file = await makePdf(MAX_TUTOR_PDF_PAGES + 5);
    const prepared = await preparePdfForTutor(file);
    expect(prepared.originalPageCount).toBe(MAX_TUTOR_PDF_PAGES + 5);
    expect(prepared.pageCount).toBe(MAX_TUTOR_PDF_PAGES);
    expect(prepared.trimmed).toBe(true);
    expect(prepared.file.size).toBeGreaterThan(0);
  });

  it("rejects a PDF above the tutor's 4.5 MB upload limit", async () => {
    const file = new File(["%PDF"], "huge.pdf", { type: "application/pdf" });
    Object.defineProperty(file, "size", { value: MAX_TUTOR_PDF_BYTES + 1 });
    await expect(preparePdfForTutor(file)).rejects.toThrow("larger than 4.5 MB");
  });

  it("creates a PDF source the tutor can read before text extraction finishes", () => {
    const pdfSource = createPdfSourceMaterial({
      file: new File(["%PDF"], "scan.pdf", { type: "application/pdf" }),
      name: "scan.pdf",
      base64: "JVBERg==",
      pageCount: 8,
      originalPageCount: 8,
      trimmed: false,
    });
    expect(pdfSource.kind).toBe("pdf");
    expect(pdfSource.excerpt).toContain("reads the original pages");
    expect(describeSource(pdfSource)).toContain("read directly by the tutor");
    expect(describeSource(pdfSource)).toContain("8 pages");
  });

  it("describes a source for the drawer", () => {
    expect(describeSource(source())).toContain("PDF");
    expect(describeSource(source())).toContain("4 pages");
    expect(describeSource(source({ truncated: true }))).toContain("first 20 pages kept");
  });
});
