import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

/**
 * Serves the pdf.js worker from the app's own origin (hashed static asset)
 * instead of a third-party CDN. The worker parses uploaded PDFs, so loading
 * it from a remote origin without integrity protection was a supply-chain RCE
 * risk in the student's browser.
 */
export function configurePdfWorker(pdfjs: typeof import("pdfjs-dist")): void {
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
}
