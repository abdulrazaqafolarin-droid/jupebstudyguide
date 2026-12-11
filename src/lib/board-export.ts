/**
 * Printable lesson export.
 *
 * The board is a DOM surface, not a canvas. Instead of dragging in a heavy
 * screenshot/PDF dependency we build a clean, escaped print document and let
 * the platform's print-to-PDF handle pagination. That keeps the APK small and
 * gives the student real selectable text.
 */

import { blocksPlainText, parseBoardMarkdown } from "./board-markdown";
import { summarizeBoard } from "./board-layout";
import type { BoardStep, WhiteboardSession } from "./whiteboard-tutor";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function plain(value: string): string {
  const blocks = parseBoardMarkdown(value);
  return blocks.length ? blocksPlainText(blocks) : value.replace(/\s+/g, " ").trim();
}

function stepHtml(index: number, step: BoardStep): string {
  const visual = step.visual
    ? `<p class="meta">${escapeHtml(step.visual.kind)}${step.visual.title ? `: ${escapeHtml(step.visual.title)}` : ""}</p>`
    : "";
  const latex = step.latex ? `<p class="equation">${escapeHtml(step.latex)}</p>` : "";
  const annotations = step.annotations?.length
    ? `<p class="meta">${step.annotations.map((annotation) => escapeHtml(annotation.kind)).join(" · ")}</p>`
    : "";
  return `<section class="step">
    <p class="label">${index + 1}. ${escapeHtml(step.label)}</p>
    ${latex}
    <p>${escapeHtml(plain(step.body))}</p>
    ${visual}
    ${annotations}
  </section>`;
}

export function buildPrintableLessonHtml(session: WhiteboardSession): string {
  const board = session.board;
  const title = escapeHtml(board?.title ?? session.title);
  const summary = escapeHtml(summarizeBoard(board));
  const steps = board?.steps.map((step, index) => stepHtml(index, step)).join("") ?? "";
  const questions = (board?.questions ?? [])
    .map((question, index) => {
      const answer =
        question.kind === "short_answer"
          ? (question.acceptedAnswers ?? []).join(" / ")
          : question.options[question.correctIndex] ?? "";
      return `<section class="question">
        <p class="label">Checkpoint ${index + 1}</p>
        <p>${escapeHtml(question.prompt)}</p>
        <p class="meta">Answer: ${escapeHtml(answer)}</p>
        <p class="meta">${escapeHtml(question.explanation)}</p>
      </section>`;
    })
    .join("");
  const sources = (session.sources ?? [])
    .map((source) => `<li>${escapeHtml(source.name)} — ${escapeHtml(source.excerpt.slice(0, 220))}</li>`)
    .join("");
  const transcript = session.messages
    .filter((message) => message.role === "assistant" && message.content.trim())
    .slice(-1)
    .map((message) => `<section class="transcript"><p class="label">Tutor explanation</p><p>${escapeHtml(plain(message.content))}</p></section>`)
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #1c1917; background: #fffdf8; line-height: 1.5; }
  main { max-width: 780px; margin: 0 auto; }
  h1 { font-size: 24px; margin: 0 0 4px; letter-spacing: -0.02em; }
  .summary { color: #57534e; margin: 0 0 24px; font-size: 13px; }
  .step, .question, .transcript { break-inside: avoid; border: 1px solid #e7e5e4; border-radius: 12px; padding: 14px 16px; margin: 0 0 12px; background: #fff; }
  .label { margin: 0 0 4px; font-weight: 700; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #9a3412; }
  .equation { font-family: ui-monospace, "Cascadia Mono", monospace; background: #f5f5f4; padding: 6px 8px; border-radius: 6px; }
  .meta { color: #78716c; font-size: 12px; margin: 4px 0; }
  ul { padding-left: 18px; }
  .footer { margin-top: 28px; font-size: 11px; color: #a8a29e; text-align: center; }
  @media print { body { padding: 0; background: #fff; } .step, .question, .transcript { border-color: #d6d3d1; } }
</style>
</head>
<body>
<main>
  <h1>${title}</h1>
  <p class="summary">${summary}</p>
  ${steps}
  ${questions}
  ${transcript}
  ${sources ? `<section class="transcript"><p class="label">Sources</p><ul>${sources}</ul></section>` : ""}
  <p class="footer">Rutex Whiteboard Tutor · ${escapeHtml(new Date(session.updatedAt || Date.now()).toLocaleDateString())}</p>
</main>
</body>
</html>`;
}

/** Opens the printable lesson. Returns false when a popup is blocked. */
export function printLesson(session: WhiteboardSession): boolean {
  if (typeof window === "undefined") return false;
  const html = buildPrintableLessonHtml(session);
  const popup = window.open("", "_blank", "noopener,noreferrer,width=900,height=1100");
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  window.setTimeout(() => {
    try {
      popup.print();
    } catch {
      // The student can still use the browser's print command.
    }
  }, 350);
  return true;
}
