import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { useAttachment } from "./useAttachment";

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

describe("useAttachment", () => {
  it("prepares a PDF before handing it to the tutor", async () => {
    const file = await makePdf(24, "worksheet.PDF", "");
    const { result } = renderHook(() => useAttachment());

    await act(async () => {
      await result.current.addAttachment(file);
    });

    expect(result.current.attachment).not.toBeNull();
    expect(result.current.attachment).toMatchObject({
      mimeType: "application/pdf",
      name: "worksheet.PDF",
    });
    const prepared = await PDFDocument.load(base64Bytes(result.current.attachment!.base64));
    expect(prepared.getPageCount()).toBe(20);
  });
});
