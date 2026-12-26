import { preparePdfForTutor } from "@/lib/lesson-materials";

/** chat-proxy's inline attachment transport cap: 6,000,000 base64 chars each. */
export const MAX_ATTACHMENT_BASE64_CHARS = 6_000_000;
/** chat-proxy's combined cap across a whole request. */
export const MAX_TOTAL_ATTACHMENT_BASE64_CHARS = 12_000_000;

export interface PreparedTutorAttachment {
  /** The file the tutor receives. For PDFs this is the trimmed copy. */
  file: File;
  base64: string;
  mimeType: string;
  name: string;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export function isPdfFile(file: File): boolean {
  return (file.type || "").toLowerCase() === "application/pdf" || /\.pdf$/i.test(file.name);
}

/** Some mobile pickers report a blank or generic MIME type for a valid file. */
export function normalizedMimeType(file: File): string {
  if (/\.pdf$/i.test(file.name)) return "application/pdf";
  const declared = (file.type || "").toLowerCase();
  if (declared && declared !== "application/octet-stream") {
    return declared === "image/jpg" ? "image/jpeg" : declared;
  }
  const extension = file.name.toLowerCase().split(".").pop() || "";
  return MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.split(",")[1] || "");
    };
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
}

/**
 * Keep inline attachments inside chat-proxy's per-file and combined limits.
 * Callers pass the newest/most important files first; anything over a cap is
 * dropped rather than turning the whole request into a 413.
 */
export function fitAttachmentsForTransport<T extends { base64: string }>(
  attachments: readonly T[],
  alreadyUsed = 0,
): { accepted: T[]; used: number } {
  const accepted: T[] = [];
  let used = alreadyUsed;
  for (const attachment of attachments) {
    const length = attachment.base64?.length ?? 0;
    if (!length) continue;
    if (length > MAX_ATTACHMENT_BASE64_CHARS) continue;
    if (used + length > MAX_TOTAL_ATTACHMENT_BASE64_CHARS) continue;
    accepted.push(attachment);
    used += length;
  }
  return { accepted, used };
}

/**
 * Turn a selected file into the exact payload the tutor receives. PDFs go
 * through the same source-size, first-20-pages and inline-cap preparation as
 * whiteboard materials, so every AI surface sends a readable, bounded document
 * rather than relying on the browser's MIME guess or an untrimmed upload.
 */
export async function prepareTutorAttachment(file: File): Promise<PreparedTutorAttachment> {
  if (isPdfFile(file)) {
    const prepared = await preparePdfForTutor(file);
    return {
      file: prepared.file,
      base64: prepared.base64,
      mimeType: "application/pdf",
      name: prepared.name,
    };
  }

  return {
    file,
    base64: await fileToBase64(file),
    mimeType: normalizedMimeType(file),
    name: file.name,
  };
}
