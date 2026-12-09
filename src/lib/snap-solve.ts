import type { ExamProgramId } from "@/lib/exam-program";

/**
 * Snap & Solve — the reference app's camera-first solve loop, adapted to
 * JUPEB/JAMB. A student photographs a question, Kito reads it and teaches the
 * method in a fixed structure. The feature deliberately reuses the existing
 * vision + streaming tutor path; there is no second AI backend.
 */

export const SNAP_SUBJECTS = [
  { id: "general", label: "Any subject" },
  { id: "physics", label: "Physics" },
  { id: "chemistry", label: "Chemistry" },
  { id: "biology", label: "Biology" },
  { id: "math", label: "Mathematics" },
  { id: "english", label: "English" },
  { id: "economics", label: "Economics" },
  { id: "government", label: "Government" },
  { id: "literature", label: "Literature" },
] as const;

export type SnapSubjectId = (typeof SNAP_SUBJECTS)[number]["id"];

export const SNAP_FOLLOW_UPS = [
  "Explain the working more slowly",
  "Why is that the right method?",
  "Show a similar example",
  "What mistake should I avoid?",
] as const;

export const SNAP_HISTORY_LIMIT = 20;

export function isSnapSubjectId(value: unknown): value is SnapSubjectId {
  return typeof value === "string" && SNAP_SUBJECTS.some((subject) => subject.id === value);
}

export function getSnapSubjectLabel(value: SnapSubjectId): string {
  return SNAP_SUBJECTS.find((subject) => subject.id === value)?.label ?? "Any subject";
}

export function buildSnapSolveSystemPrompt(programme: ExamProgramId): string {
  const exam = programme === "jamb" ? "JAMB" : "JUPEB";
  return [
    `You are Kito, a patient ${exam} tutor helping a student with a photographed question.`,
    "Read the question in the image exactly as written. If a number, unit, label or diagram is unreadable, say precisely what is unclear and ask for a clearer photo instead of inventing it.",
    "If the image contains several questions, solve the most prominent one and tell the student which one you chose.",
    "Answer in this fixed structure, using short headings:",
    "**What the question asks** — one sentence.",
    "**Given** — a short list of the known values or conditions.",
    "**Method** — the idea or formula and why it applies.",
    "**Working** — numbered steps, showing substitutions and units.",
    "**Final answer** — bold, with units where relevant.",
    "**Exam tip** — one sentence about the common trap or a quick sanity check.",
    "Use LaTeX $...$ for every mathematical expression.",
    "Keep the answer under 500 words unless the question genuinely needs more.",
    "Never mention model names, providers, APIs, tokens, quotas, internal tools or raw error text.",
    "If the student asks a follow-up, answer only that follow-up while keeping the same question in mind.",
  ].join(" ");
}

export function buildSnapSolveUserMessage(options: {
  programme: ExamProgramId;
  subject: SnapSubjectId;
  note?: string;
}): string {
  const { programme, subject, note } = options;
  return [
    `Exam programme: ${programme.toUpperCase()}`,
    `Subject: ${getSnapSubjectLabel(subject)}`,
    note?.trim() ? `The student added: ${note.trim()}` : "",
    "Please solve the attached question using the required structure.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Strip markdown/LaTeX noise so a history row is readable at a glance. */
export function buildSnapPreview(answer: string, maxLength = 140): string {
  const clean = answer
    .replace(/\$\$?/g, "")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/\\/g, "")
    .replace(/[{}]/g, "")
    .replace(/[*_`#>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export interface SnapSolveRecord {
  id: string;
  programme: ExamProgramId;
  subject: SnapSubjectId;
  preview: string;
  answer: string;
  createdAt: number;
}

function isProgramme(value: unknown): value is ExamProgramId {
  return value === "jupeb" || value === "jamb";
}

/** Validate stored history so a corrupt entry can never break the page. */
export function parseSnapHistory(raw: unknown): SnapSolveRecord[] {
  if (!Array.isArray(raw)) return [];
  const records: SnapSolveRecord[] = [];
  for (const value of raw) {
    if (!value || typeof value !== "object") continue;
    const record = value as Partial<SnapSolveRecord>;
    if (
      typeof record.id !== "string" ||
      !isProgramme(record.programme) ||
      !isSnapSubjectId(record.subject) ||
      typeof record.answer !== "string" ||
      !record.answer.trim() ||
      typeof record.createdAt !== "number" ||
      !Number.isFinite(record.createdAt)
    ) {
      continue;
    }
    records.push({
      id: record.id.slice(0, 80),
      programme: record.programme,
      subject: record.subject,
      preview: typeof record.preview === "string" && record.preview.trim()
        ? record.preview.slice(0, 200)
        : buildSnapPreview(record.answer),
      answer: record.answer.slice(0, 24_000),
      createdAt: record.createdAt,
    });
    if (records.length >= SNAP_HISTORY_LIMIT) break;
  }
  return records;
}

export function addSnapHistoryRecord(
  history: SnapSolveRecord[],
  record: SnapSolveRecord,
  limit = SNAP_HISTORY_LIMIT,
): SnapSolveRecord[] {
  if (!record.answer.trim()) return history;
  const next = [record, ...history.filter((item) => item.id !== record.id)];
  return next.slice(0, Math.max(0, limit));
}

/** Replace a saved answer after a follow-up, keeping the row in place. */
export function updateSnapHistoryRecord(
  history: SnapSolveRecord[],
  id: string,
  answer: string,
): SnapSolveRecord[] {
  if (!answer.trim()) return history;
  return history.map((record) =>
    record.id === id
      ? { ...record, answer, preview: buildSnapPreview(answer) }
      : record,
  );
}

export function createSnapRecord(options: {
  programme: ExamProgramId;
  subject: SnapSubjectId;
  answer: string;
  createdAt?: number;
}): SnapSolveRecord {
  const createdAt = options.createdAt ?? Date.now();
  return {
    id: `snap-${createdAt}-${Math.random().toString(36).slice(2, 8)}`,
    programme: options.programme,
    subject: options.subject,
    preview: buildSnapPreview(options.answer),
    answer: options.answer,
    createdAt,
  };
}

/** Short, locale-neutral timestamp for the recent-solutions list. */
export function formatSnapTimestamp(createdAt: number, now = Date.now()): string {
  const elapsed = Math.max(0, now - createdAt);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
