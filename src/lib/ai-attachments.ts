import { preparePdfForTutor } from "@/lib/lesson-materials";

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
 * Turn a selected file into the exact payload the tutor receives. PDFs go
 * through the same 4.5 MB/first-20-pages preparation as whiteboard materials,
 * so every AI surface sends a readable, bounded document rather than relying
 * on the browser's MIME guess or an untrimmed upload.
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
