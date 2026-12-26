/**
 * Lesson materials — turn the files a student already has into text the tutor
 * can actually use. PDFs are trimmed and sent to the tutor as whole documents,
 * then read page by page for the saved text preview; DOCX is unzipped in the
 * browser, images go through OCR, and plain text passes straight through.
 *
 * The extracted text is never dumped wholesale into a prompt. `selectSourceContext`
 * picks the passages that overlap the student's question, so a 300-page PDF
 * costs the same as the two pages that matter.
 */

import type { MaterialKind, SourceMaterial } from "@/lib/whiteboard-tutor";
import { configurePdfWorker } from "@/lib/pdf-worker";

export interface MaterialProgress {
  stage: string;
  pct: number;
  page?: number;
  pages?: number;
}

export interface ExtractedMaterial {
  text: string;
  pages?: number;
  charCount: number;
  truncated: boolean;
}

const MAX_SOURCE_TEXT = 600_000;
const MAX_PDF_PAGES = 500;
const MAX_OCR_PDF_PAGES = 12;

/**
 * Tutor attachment contract: chat-proxy accepts at most 6,000,000 base64
 * characters per attachment. That is 4.5 MB of PDF bytes. The source file may
 * be up to 20 MB like the reference flow, but it is trimmed to the first 20
 * pages and then to the largest page prefix that fits inline.
 */
export const MAX_TUTOR_PDF_BYTES = 4_500_000;
export const MAX_TUTOR_PDF_SOURCE_BYTES = 20 * 1024 * 1024;
export const MAX_TUTOR_PDF_PAGES = 20;

export interface PreparedPdf {
  /** The exact file the tutor receives, trimmed to the page limit. */
  file: File;
  /**
   * Raw bytes after the same trimming. PDF text extraction reads these
   * directly so a browser that fails to re-read a newly built File/Blob can
   * still index the attached pages.
   */
  bytes?: Uint8Array;
  base64: string;
  name: string;
  pageCount: number;
  originalPageCount: number;
  trimmed: boolean;
}

function clampPct(value: number): number {
  return Math.min(99, Math.max(1, Math.round(value)));
}

function safePdfName(name: string): string {
  const base = Array.from((name || "document.pdf").trim())
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127 ? "_" : character;
    })
    .join("")
    .replace(/[<>:"/\\|?*$+#'`@^{}[\]]/g, "_")
    .trim();
  const clean = base || "document.pdf";
  const named = clean.length > 120 ? `${clean.slice(0, 116)}.pdf` : clean;
  return named.toLowerCase().endsWith(".pdf") ? named : `${named}.pdf`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function materialKind(file: File): MaterialKind | null {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (name.endsWith(".docx")) return "docx";
  if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(name)) return "image";
  if (
    file.type.startsWith("text/") ||
    /\.(txt|md|markdown|csv|json)$/i.test(name)
  ) {
    return "text";
  }
  return null;
}

function normalizeText(value: string): string {
  return value
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function truncateText(text: string): { text: string; truncated: boolean } {
  if (text.length <= MAX_SOURCE_TEXT) return { text, truncated: false };
  return {
    text: `${text.slice(0, MAX_SOURCE_TEXT)}\n\n[The rest of this file was too large to keep in the lesson.]`,
    truncated: true,
  };
}

async function extractPlainText(
  file: File,
  onProgress: (progress: MaterialProgress) => void,
): Promise<ExtractedMaterial> {
  onProgress({ stage: "Reading the file", pct: 35 });
  const raw = normalizeText(await file.text());
  if (!raw) throw new Error("That file has no readable text.");
  const clipped = truncateText(raw);
  onProgress({ stage: "Read", pct: 99 });
  return {
    text: clipped.text,
    charCount: clipped.text.length,
    truncated: clipped.truncated,
  };
}

async function extractPdfText(
  file: File,
  onProgress: (progress: MaterialProgress) => void,
  sourceBytes?: Uint8Array,
): Promise<ExtractedMaterial> {
  onProgress({ stage: "Opening the PDF", pct: 5 });
  const pdfjs = await import("pdfjs-dist");
  configurePdfWorker(pdfjs);

  // Copy the caller's bytes because PDF.js transfers the buffer to its worker.
  const data = sourceBytes ? sourceBytes.slice() : await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pages = Math.min(pdf.numPages, MAX_PDF_PAGES);
  let fullText = "";

  for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
    if (fullText.length >= MAX_SOURCE_TEXT) break;
    onProgress({
      stage: `Reading page ${pageNumber} of ${pages}`,
      pct: clampPct(8 + (pageNumber / pages) * 78),
      page: pageNumber,
      pages,
    });
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (pageText) fullText += `\n\n[Page ${pageNumber}]\n${pageText}`;
  }

  let finalText = normalizeText(fullText);

  // A scanned PDF returns almost no text. OCR a bounded number of pages so a
  // photographed handout still works without turning a 300-page scan into a
  // ten-minute blocking job.
  if (finalText.length < 50) {
    const ocrPages = Math.min(pdf.numPages, MAX_OCR_PDF_PAGES);
    onProgress({
      stage: `This PDF is scanned. Reading ${ocrPages} page${ocrPages === 1 ? "" : "s"} with OCR`,
      pct: 30,
      pages: ocrPages,
    });
    const Tesseract = (await import("tesseract.js")).default;
    finalText = "";
    for (let pageNumber = 1; pageNumber <= ocrPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1.7 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) continue;
      await page.render({ canvas, viewport }).promise;
      const { data } = await Tesseract.recognize(canvas, "eng", {
        logger: (message) => {
          if (message.status === "recognizing text") {
            onProgress({
              stage: `OCR on page ${pageNumber} of ${ocrPages}`,
              pct: clampPct(30 + ((pageNumber - 1 + message.progress) / ocrPages) * 66),
              page: pageNumber,
              pages: ocrPages,
            });
          }
        },
      });
      if (data.text.trim()) finalText += `\n\n[Page ${pageNumber}]\n${data.text.trim()}`;
    }
    finalText = normalizeText(finalText);
  }

  if (!finalText) {
    throw new Error(
      "No readable text came out of that PDF. If it is a scan, try clearer photos of the pages.",
    );
  }
  const clipped = truncateText(finalText);
  onProgress({ stage: "Ready", pct: 99 });
  return {
    text: clipped.text,
    pages: pdf.numPages,
    charCount: clipped.text.length,
    truncated: clipped.truncated || pdf.numPages > pages,
  };
}

/**
 * Prepare a PDF the way the reference tutor client does before upload: accept
 * a source PDF up to 20 MB and keep the first 20 pages. Because this app sends
 * the PDF inline through chat-proxy (not to a server-side material pipeline),
 * a trimmed PDF that still exceeds the 4.5 MB inline cap is reduced to the
 * largest page prefix that fits. The returned base64 is what goes to Gemini as
 * an inline PDF attachment.
 */
export async function preparePdfForTutor(
  file: File,
  onProgress: (progress: MaterialProgress) => void = () => {},
): Promise<PreparedPdf> {
  if (file.size > MAX_TUTOR_PDF_SOURCE_BYTES) {
    throw new Error("That PDF is larger than 20 MB. Choose a smaller file or split it.");
  }
  if (file.size === 0) throw new Error("That PDF is empty.");

  onProgress({ stage: "Checking the PDF", pct: 8 });
  const { PDFDocument } = await import("pdf-lib");
  let source: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    source = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(detail)) {
      throw new Error("This PDF is password-protected. Remove the password and attach it again.");
    }
    throw new Error("That PDF is damaged and could not be opened.");
  }

  const originalPageCount = source.getPageCount();
  if (originalPageCount === 0) throw new Error("That PDF has no readable pages.");
  const pageLimit = Math.min(originalPageCount, MAX_TUTOR_PDF_PAGES);
  let bytes: Uint8Array;
  let pageCount = originalPageCount;
  let trimmed = false;

  const clippedBytes = async (count: number): Promise<Uint8Array> => {
    const clipped = await PDFDocument.create();
    const copied = await clipped.copyPages(
      source,
      Array.from({ length: count }, (_, index) => index),
    );
    copied.forEach((page) => clipped.addPage(page));
    return clipped.save();
  };

  if (originalPageCount > MAX_TUTOR_PDF_PAGES) {
    onProgress({
      stage: `Keeping the first ${MAX_TUTOR_PDF_PAGES} pages`,
      pct: 20,
      pages: MAX_TUTOR_PDF_PAGES,
    });
    bytes = await clippedBytes(MAX_TUTOR_PDF_PAGES);
    pageCount = MAX_TUTOR_PDF_PAGES;
    trimmed = true;
  } else {
    bytes = await source.save();
  }

  // A 300-page handbook is already down to 20 pages here. A scanned 20-page
  // handout can still be heavier than the inline transport cap, so find the
  // largest prefix of pages that fits instead of rejecting the whole file.
  if (bytes.length > MAX_TUTOR_PDF_BYTES) {
    onProgress({
      stage: "Reducing the PDF to fit the tutor upload limit",
      pct: 30,
      pages: pageLimit,
    });
    // Rebuilding the page prefix drops document metadata and attachments, so
    // try all pageLimit pages first (only relevant for sources not already
    // clipped above) before reducing the page count.
    let bestBytes: Uint8Array | null = null;
    let bestCount = 0;
    if (originalPageCount <= MAX_TUTOR_PDF_PAGES) {
      const fullClipped = await clippedBytes(pageLimit);
      if (fullClipped.length <= MAX_TUTOR_PDF_BYTES) {
        bestBytes = fullClipped;
        bestCount = pageLimit;
      }
    }
    if (!bestBytes) {
      let low = 1;
      let high = pageLimit - 1;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const candidate = await clippedBytes(mid);
        if (candidate.length <= MAX_TUTOR_PDF_BYTES) {
          bestCount = mid;
          bestBytes = candidate;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
    }
    if (!bestBytes || bestCount < 1) {
      throw new Error(
        "This PDF's first page is still larger than the whiteboard's 4.5 MB inline limit. Choose a smaller file or split it.",
      );
    }
    bytes = bestBytes;
    pageCount = bestCount;
    trimmed = true;
    onProgress({
      stage: `Keeping the first ${pageCount} page${pageCount === 1 ? "" : "s"} to fit the upload limit`,
      pct: 72,
      pages: pageCount,
    });
  }

  const name = safePdfName(file.name);
  const prepared = new File([bytes as BlobPart], name, { type: "application/pdf" });
  if (prepared.size > MAX_TUTOR_PDF_BYTES) {
    throw new Error("That PDF is still larger than 4.5 MB after trimming. Try a smaller file.");
  }

  onProgress({ stage: "PDF ready", pct: 99, pages: pageCount });
  return {
    file: prepared,
    bytes,
    base64: bytesToBase64(bytes),
    name,
    pageCount,
    originalPageCount,
    trimmed,
  };
}

async function extractImageText(
  file: File,
  onProgress: (progress: MaterialProgress) => void,
): Promise<ExtractedMaterial> {
  onProgress({ stage: "Reading the image with OCR", pct: 12 });
  const Tesseract = (await import("tesseract.js")).default;
  const { data } = await Tesseract.recognize(file, "eng", {
    logger: (message) => {
      if (message.status === "recognizing text") {
        onProgress({
          stage: "Reading the image with OCR",
          pct: clampPct(12 + message.progress * 86),
        });
      }
    },
  });
  const text = normalizeText(data.text);
  if (!text) throw new Error("No readable text was found in that image.");
  const clipped = truncateText(text);
  onProgress({ stage: "Ready", pct: 99 });
  return { text: clipped.text, charCount: clipped.text.length, truncated: clipped.truncated };
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    );
}

/** Pure DOCX text extraction, exported so the XML rules can be tested. */
export function extractDocxXmlText(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab[^>]*\/>/g, " ")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n");
  const stripped = withBreaks.replace(/<[^>]+>/g, "");
  return normalizeText(decodeXmlEntities(stripped));
}

async function decompressRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot open Word files. Try exporting the document as a PDF.");
  }
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readZipEntry(bytes: Uint8Array, wantedName: string): Promise<Uint8Array | null> {
  if (bytes.length < 22) throw new Error("That Word file is not a valid .docx archive.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minimum = Math.max(0, bytes.length - 65_557);
  let eocd = -1;
  for (let index = bytes.length - 22; index >= minimum; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error("That Word file is not a valid .docx archive.");

  const entryCount = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();

  for (let entry = 0; entry < entryCount; entry += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));

    if (name === wantedName) {
      if (view.getUint32(localOffset, true) !== 0x04034b50) return null;
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const data = bytes.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return data;
      if (method === 8) return decompressRaw(data);
      throw new Error("That Word file uses compression this browser cannot read.");
    }

    offset += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

async function extractDocxText(
  file: File,
  onProgress: (progress: MaterialProgress) => void,
): Promise<ExtractedMaterial> {
  onProgress({ stage: "Unpacking the Word document", pct: 20 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const documentXml = await readZipEntry(bytes, "word/document.xml");
  if (!documentXml) throw new Error("That Word file has no readable document text.");
  onProgress({ stage: "Reading the document", pct: 70 });
  const text = extractDocxXmlText(new TextDecoder().decode(documentXml));
  if (!text) throw new Error("That Word file has no readable text.");
  const clipped = truncateText(text);
  onProgress({ stage: "Ready", pct: 99 });
  return { text: clipped.text, charCount: clipped.text.length, truncated: clipped.truncated };
}

export async function extractMaterial(
  file: File,
  onProgress: (progress: MaterialProgress) => void = () => {},
  options?: { pdfBytes?: Uint8Array },
): Promise<ExtractedMaterial> {
  const kind = materialKind(file);
  if (!kind) {
    throw new Error("Use a PDF, DOCX, text file or a clear photo of a page.");
  }
  if (file.size === 0) throw new Error("That file is empty.");
  if (kind === "pdf") return extractPdfText(file, onProgress, options?.pdfBytes);
  if (kind === "docx") return extractDocxText(file, onProgress);
  if (kind === "image") return extractImageText(file, onProgress);
  return extractPlainText(file, onProgress);
}

export function materialKindFor(file: File): MaterialKind | null {
  return materialKind(file);
}

function newId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `src-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function buildSourceExcerpt(text: string, max = 900): string {
  const clean = text
    .replace(/\[Page \d+\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function createSourceMaterial(
  file: File,
  extraction: ExtractedMaterial,
  now = Date.now(),
): SourceMaterial {
  const placed = extraction.text.slice(0, 500_000);
  return {
    id: newId(),
    name: file.name,
    kind: materialKind(file) ?? "text",
    mimeType: file.type || "application/octet-stream",
    size: file.size,
    pages: extraction.pages,
    charCount: extraction.charCount,
    excerpt: buildSourceExcerpt(extraction.text),
    text: placed,
    truncated: extraction.truncated,
    createdAt: now,
  };
}

/** A PDF source can exist before its optional text preview has been read. */
export function createPdfSourceMaterial(
  prepared: PreparedPdf,
  now = Date.now(),
): SourceMaterial {
  const source = createSourceMaterial(
    prepared.file,
    {
      text: "",
      pages: prepared.pageCount,
      charCount: 0,
      truncated: prepared.trimmed,
    },
    now,
  );
  return {
    ...source,
    excerpt: "PDF attached — the tutor reads the original pages directly.",
  };
}

interface SourceChunk {
  source: SourceMaterial;
  index: number;
  label: string;
  text: string;
  score: number;
}

function textChunks(source: SourceMaterial): Array<{ label: string; text: string }> {
  const text = (source.text || source.excerpt || "").trim();
  if (!text) return [];
  const pageSections = text.split(/\n\n(?=\[Page \d+\])/).filter(Boolean);
  const sections =
    pageSections.length > 1
      ? pageSections
      : text
          .split(/\n{2,}/)
          .filter((part) => part.trim().length > 0);

  const output: Array<{ label: string; text: string }> = [];
  for (const section of sections) {
    const page = section.match(/^\[Page (\d+)\]/);
    const label = page ? `${source.name}, page ${page[1]}` : source.name;
    const clean = section.replace(/^\[Page \d+\]\s*/, "").trim();
    if (!clean) continue;
    // Keep chunks small enough that four sources still fit a prompt.
    for (let start = 0; start < clean.length; start += 1_100) {
      output.push({ label, text: clean.slice(start, start + 1_100).trim() });
    }
  }
  return output;
}

function queryTerms(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((term) => term.length >= 3),
    ),
  ).slice(0, 40);
}

/**
 * Picks the passages that best overlap the question. Ties preserve document
 * order, so a lesson built from "chapter 4" still reads like chapter 4.
 */
export function selectSourceContext(
  sources: SourceMaterial[],
  query: string,
  maxChars = 14_000,
): string {
  if (!sources.length) return "";
  const terms = queryTerms(query);
  const chunks: SourceChunk[] = [];

  sources.forEach((source, sourceIndex) => {
    textChunks(source).forEach((chunk, index) => {
      const haystack = chunk.text.toLowerCase();
      const labelBonus = source.name.toLowerCase().split(/\W+/).filter((part) => part.length >= 4);
      let score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
      if (terms.some((term) => labelBonus.includes(term))) score += 1.5;
      chunks.push({ source, index: index + sourceIndex * 10_000, label: chunk.label, text: chunk.text, score });
    });
  });

  if (!chunks.length) return "";
  const ranked = [...chunks].sort((a, b) => b.score - a.score || a.index - b.index);
  const chosen: SourceChunk[] = [];
  let length = 0;
  for (const chunk of ranked) {
    const header = `\n\n[Source: ${chunk.label}]\n`;
    if (length + header.length + chunk.text.length > maxChars && chosen.length > 0) break;
    chosen.push(chunk);
    length += header.length + chunk.text.length;
    if (chosen.length >= 12) break;
  }

  return chosen
    .sort((a, b) => a.index - b.index)
    .map((chunk) => `[Source: ${chunk.label}]\n${chunk.text}`)
    .join("\n\n");
}

export function describeSource(source: SourceMaterial): string {
  const bits = [source.kind.toUpperCase()];
  if (source.pages) bits.push(`${source.pages} page${source.pages === 1 ? "" : "s"}`);
  if (source.kind === "pdf" && source.charCount === 0) bits.push("read directly by the tutor");
  else bits.push(`${Math.max(1, Math.round(source.charCount / 1_000))}k chars`);
  if (source.truncated) bits.push(source.kind === "pdf" ? "first 20 pages kept" : "trimmed");
  return bits.join(" · ");
}
