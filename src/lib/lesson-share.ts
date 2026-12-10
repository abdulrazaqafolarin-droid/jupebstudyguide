/**
 * Lesson sharing — a share link contains a compact, read-only copy of the
 * lesson (plan, board, questions and the spoken explanation). Ink and private
 * source material stay on the device that made them.
 */

import {
  createSession,
  extractLessonText,
  normalizeSession,
  sanitizeBoardLesson,
  sanitizeLessonPlan,
  type BoardLesson,
  type LessonPlan,
  type TutorMode,
  type WhiteboardMessage,
  type WhiteboardProgram,
  type WhiteboardSession,
} from "@/lib/whiteboard-tutor";

interface SharePayload {
  v: 1;
  title: string;
  subject: string | null;
  program: WhiteboardProgram;
  mode: TutorMode;
  board: BoardLesson | null;
  plan: LessonPlan | null;
  answers: Record<string, number>;
  messages: Array<{ role: "user" | "assistant"; content: string; createdAt: number }>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function encodePayload(payload: SharePayload): string {
  return bytesToBase64(new TextEncoder().encode(JSON.stringify(payload)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodePayload(value: string): SharePayload | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64ToBytes(value))) as Partial<SharePayload>;
    if (!parsed || parsed.v !== 1 || typeof parsed.title !== "string") return null;
    return {
      v: 1,
      title: parsed.title.slice(0, 120),
      subject: typeof parsed.subject === "string" ? parsed.subject.slice(0, 80) : null,
      program: parsed.program === "jamb" ? "jamb" : "jupeb",
      mode: parsed.mode === "live" ? "live" : "notes",
      board: sanitizeBoardLesson(parsed.board),
      plan: sanitizeLessonPlan(parsed.plan),
      answers: parsed.answers && typeof parsed.answers === "object" ? parsed.answers : {},
      messages: Array.isArray(parsed.messages)
        ? parsed.messages
            .filter(
              (message): message is SharePayload["messages"][number] =>
                Boolean(message) &&
                (message.role === "user" || message.role === "assistant") &&
                typeof message.content === "string",
            )
            .slice(-12)
            .map((message) => ({
              role: message.role,
              content: message.content.slice(0, 8_000),
              createdAt: Number.isFinite(message.createdAt) ? message.createdAt : Date.now(),
            }))
        : [],
    };
  } catch {
    return null;
  }
}

export function buildSharePayload(session: WhiteboardSession): SharePayload {
  const normalized = normalizeSession(session);
  return {
    v: 1,
    title: normalized.title.slice(0, 120),
    subject: normalized.subject,
    program: normalized.examProgram,
    mode: normalized.mode,
    board: normalized.board,
    plan: normalized.plan,
    answers: normalized.answers,
    messages: normalized.messages.slice(-10).map((message) => ({
      role: message.role,
      content: extractLessonText(message.content).slice(0, 8_000) || message.content.slice(0, 8_000),
      createdAt: message.createdAt,
    })),
  };
}

export function encodeSharePayload(session: WhiteboardSession): string {
  return encodePayload(buildSharePayload(session));
}

export function buildShareUrl(session: WhiteboardSession, baseUrl: string): string {
  const cleanBase = baseUrl.split("#")[0];
  return `${cleanBase}#share=${encodeSharePayload(session)}`;
}

export function parseSharedLesson(hash: string, now = Date.now()): WhiteboardSession | null {
  const value = hash.includes("share=") ? hash.split("share=")[1]?.split("&")[0] : "";
  if (!value) return null;
  const payload = decodePayload(value);
  if (!payload) return null;

  const session = createSession({
    title: payload.title,
    subject: payload.subject,
    examProgram: payload.program,
    mode: payload.mode,
    now,
  });
  return {
    ...session,
    board: payload.board,
    plan: payload.plan,
    answers: payload.answers,
    messages: payload.messages.map((message, index): WhiteboardMessage => ({
      id: `shared-${index}`,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
    })),
    updatedAt: now,
  };
}

export function buildLessonShareText(session: WhiteboardSession): string {
  const normalized = normalizeSession(session);
  const lines: string[] = [`# ${normalized.title}`];
  const meta = [normalized.subject, normalized.examProgram.toUpperCase(), normalized.mode === "live" ? "Live lesson" : "Board notes"]
    .filter(Boolean)
    .join(" · ");
  if (meta) lines.push(meta);

  if (normalized.plan?.steps.length) {
    lines.push("", "## Plan");
    normalized.plan.steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
  }

  if (normalized.board?.steps.length) {
    lines.push("", `## ${normalized.board.title}`);
    normalized.board.steps.forEach((step) => {
      lines.push("", `### ${step.label}`, step.body);
      if (step.latex) lines.push("", `$$${step.latex}$$`);
    });
  }

  const questions = normalized.board?.questions ?? [];
  if (questions.length) {
    lines.push("", "## Checkpoints");
    questions.forEach((question, index) => {
      lines.push("", `${index + 1}. ${question.prompt}`);
      question.options.forEach((option, optionIndex) => {
        lines.push(`   ${String.fromCharCode(65 + optionIndex)}. ${option}`);
      });
      const selected = normalized.answers[question.id];
      lines.push(
        `   Answer: ${String.fromCharCode(65 + question.correctIndex)}${Number.isInteger(selected) ? ` · you chose ${String.fromCharCode(65 + selected)}` : ""}`,
      );
      lines.push(`   ${question.explanation}`);
    });
  }

  const explanation = [...normalized.messages]
    .reverse()
    .find((message) => message.role === "assistant")?.content;
  if (explanation) {
    const visible = extractLessonText(explanation).trim();
    if (visible) lines.push("", "## Tutor explanation", visible);
  }

  lines.push("", "— Shared from Rutex Whiteboard Tutor");
  return lines.join("\n");
}
