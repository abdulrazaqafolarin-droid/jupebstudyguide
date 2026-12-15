import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  isPdfFile,
  normalizedMimeType,
  prepareTutorAttachment,
} from "./ai-attachments";

async function makePdf(pages: number, name = "notes.pdf", type = "application/pdf"): Promise<File> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 1; index <= pages; index += 1) {
    const page = document.addPage();
    page.drawText(`Page ${index}`, { x: 40, y: 720, size: 12, font });
  }
  const bytes = await document.save();
  return new File([bytes as BlobPart], name, { type });
}

function base64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

describe("AI attachments", () => {
  it("recognises a PDF by extension when the browser leaves the MIME type blank", () => {
    const file = new File(["%PDF"], "sheet.PDF", { type: "" });
    expect(isPdfFile(file)).toBe(true);
    expect(normalizedMimeType(file)).toBe("application/pdf");
  });

  it("normalises the legacy image/jpg type Gemini does not accept", () => {
    expect(normalizedMimeType(new File(["x"], "photo.jpg", { type: "image/jpg" }))).toBe("image/jpeg");
  });

  it("trims a PDF attachment to the tutor's first 20 pages and fixes its MIME type", async () => {
    const file = await makePdf(23, "scanned.PDF", "");

    const prepared = await prepareTutorAttachment(file);
    const reloaded = await PDFDocument.load(base64Bytes(prepared.base64));

    expect(prepared.mimeType).toBe("application/pdf");
    expect(prepared.name).toBe("scanned.PDF");
    expect(prepared.file.type).toBe("application/pdf");
    expect(prepared.base64.length).toBeGreaterThan(100);
    expect(reloaded.getPageCount()).toBe(20);
  });

  it("keeps a non-PDF attachment untouched", async () => {
    const file = new File(["Projectile motion notes"], "notes.txt", { type: "text/plain" });

    const prepared = await prepareTutorAttachment(file);

    expect(prepared.file).toBe(file);
    expect(prepared.mimeType).toBe("text/plain");
    expect(prepared.name).toBe("notes.txt");
    expect(atob(prepared.base64)).toBe("Projectile motion notes");
  });
});
