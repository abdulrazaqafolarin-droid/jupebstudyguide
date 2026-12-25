/**
 * Compact client-facing grounding metadata for whiteboard RAG.
 *
 * Verified textbook passages and past-bank questions may shape the tutor's
 * explanation, but only short titles/labels leave the server. Source content,
 * options, answers and explanations never belong in a grounding event.
 */

export interface WhiteboardGroundingReference {
  kind: "textbook" | "question";
  label: string;
}

const MAX_LABEL_CHARS = 72;
const MAX_TEXTBOOK_REFS = 3;
const MAX_QUESTION_REFS = 3;
const MAX_TOTAL_REFS = 5;

function stripControlChars(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code <= 0x1f || code === 0x7f ? " " : char;
  }
  return out;
}

function cleanLabel(value: unknown, max = MAX_LABEL_CHARS): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return stripControlChars(String(value))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function addUnique(
  out: WhiteboardGroundingReference[],
  seen: Set<string>,
  ref: WhiteboardGroundingReference,
): void {
  if (out.length >= MAX_TOTAL_REFS) return;
  const label = cleanLabel(ref.label);
  if (!label) return;
  const key = `${ref.kind}:${label.toLowerCase()}`;
  if (seen.has(key)) return;
  seen.add(key);
  out.push({ kind: ref.kind, label });
}

/**
 * Accept raw retrieval rows as `unknown` so any extra fields (passages,
 * options, correct answers, explanations) are structurally impossible to read
 * or forward here.
 */
export function buildWhiteboardGroundingReferences(
  textbooks: readonly unknown[] = [],
  questions: readonly unknown[] = [],
): WhiteboardGroundingReference[] {
  const out: WhiteboardGroundingReference[] = [];
  const seen = new Set<string>();
  let textbookCount = 0;
  for (const row of textbooks) {
    if (textbookCount >= MAX_TEXTBOOK_REFS) break;
    const source = asRecord(row);
    const title = cleanLabel(source.textbook_title);
    if (!title) continue;
    const before = out.length;
    addUnique(out, seen, { kind: "textbook", label: title });
    if (out.length > before) textbookCount += 1;
  }
  let questionCount = 0;
  for (const row of questions) {
    if (questionCount >= MAX_QUESTION_REFS) break;
    const source = asRecord(row);
    const subject = cleanLabel(source.subject, 40)
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const year = cleanLabel(source.year, 8);
    const category = cleanLabel(source.category, 24).toLowerCase();
    if (!subject && !year) continue;
    const label = [year, subject, category ? `(${category})` : ""].filter(Boolean).join(" ");
    const before = out.length;
    addUnique(out, seen, { kind: "question", label });
    if (out.length > before) questionCount += 1;
  }
  return out;
}

/** SSE event carrying only compact verified metadata — never answer text. */
export function serializeWhiteboardGroundingEvent(
  references: WhiteboardGroundingReference[],
): string {
  if (references.length === 0) return "";
  return `data: ${JSON.stringify({ type: "whiteboard-grounding", references })}\n\n`;
}
