import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { useAttachment } from "./useAttachment";
import { MAX_TUTOR_PDF_SOURCE_BYTES } from "@/lib/lesson-materials";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));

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
  beforeEach(() => {
    toastError.mockClear();
  });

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

  it("accepts a source PDF above 4.5 MB and prepares the trimmed inline copy", async () => {
    const file = await makePdf(3, "large-source.pdf");
    Object.defineProperty(file, "size", { value: 5_000_000 });
    const { result } = renderHook(() => useAttachment());

    await act(async () => {
      await result.current.addAttachment(file);
    });

    expect(toastError).not.toHaveBeenCalled();
    expect(result.current.attachment).toMatchObject({
      mimeType: "application/pdf",
      name: "large-source.pdf",
    });
    expect(result.current.attachment!.base64.length).toBeLessThanOrEqual(6_000_000);
  });

  it("rejects a PDF larger than the 20 MB source limit", async () => {
    const file = await makePdf(1, "too-large.pdf");
    Object.defineProperty(file, "size", { value: MAX_TUTOR_PDF_SOURCE_BYTES + 1 });
    const { result } = renderHook(() => useAttachment());

    await act(async () => {
      await result.current.addAttachment(file);
    });

    expect(result.current.attachment).toBeNull();
    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining("larger than 20 MB"),
    );
  });
});
