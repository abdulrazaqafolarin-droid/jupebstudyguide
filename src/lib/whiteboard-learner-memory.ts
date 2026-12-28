import type { BoardQuestion, TutorMode, WhiteboardSession } from "./whiteboard-tutor";
import { resolveWhiteboardFocusProgress } from "./whiteboard-focus-progress";

/**
 * Lightweight learner memory for the Whiteboard Tutor.
 *
 * It stores only what the next lesson needs: which checkpoint skills the
 * student has practised and a short list of recent lesson titles. The model
 * gets a compact background block, never a raw transcript or a diagnosis it
 * did not earn from the student's answers.
 */
export interface LearnerSkillStat {
  label: string;
  subject: string | null;
  correct: number;
  incorrect: number;
  lastAt: number;
}

export interface LearnerLessonNote {
  title: string;
  subject: string | null;
  mode: TutorMode;
  at: number;
}

export interface WhiteboardLearnerMemory {
  version: 1;
  skills: Record<string, LearnerSkillStat>;
  recent: LearnerLessonNote[];
}

export interface WeakCheckpoint {
  question: BoardQuestion;
  status: "incorrect" | "skipped";
  /** Short, student-facing focus label. */
  label: string;
  chosen?: string;
  correctAnswer?: string;
}

export interface CheckpointMemoryInput {
  skill?: string | null;
  lessonTitle?: string | null;
  subject?: string | null;
  mode?: TutorMode;
  correct: boolean;
  at?: number;
}

export interface LessonMemoryInput {
  title: string;
  subject?: string | null;
  mode?: TutorMode;
  at?: number;
}

const MAX_SKILLS = 24;
const MAX_RECENT_LESSONS = 6;

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanSubject(value: unknown): string | null {
  return cleanText(value, 40) || null;
}

function cleanCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(10_000, Math.floor(value));
}

function cleanTimestamp(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function cleanMode(value: unknown): TutorMode {
  return value === "live" ? "live" : "notes";
}

function skillKey(label: string, subject: string | null): string {
  return `${(subject ?? "").toLowerCase()}|${label.toLowerCase()}`;
}

function lessonKey(title: string, subject: string | null): string {
  return `${(subject ?? "").toLowerCase()}|${title.toLowerCase()}`;
}

function pruneMemory(memory: WhiteboardLearnerMemory): WhiteboardLearnerMemory {
  const skills = Object.fromEntries(
    Object.entries(memory.skills)
      .sort((a, b) => b[1].lastAt - a[1].lastAt)
      .slice(0, MAX_SKILLS),
  );
  const recent = [...memory.recent]
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_RECENT_LESSONS);
  return { version: 1, skills, recent };
}

function upsertRecent(
  recent: LearnerLessonNote[],
  note: LearnerLessonNote,
): LearnerLessonNote[] {
  const key = lessonKey(note.title, note.subject);
  const withoutOldCopy = recent.filter(
    (entry) => lessonKey(entry.title, entry.subject) !== key,
  );
  return [note, ...withoutOldCopy].slice(0, MAX_RECENT_LESSONS);
}

export function emptyWhiteboardLearnerMemory(): WhiteboardLearnerMemory {
  return { version: 1, skills: {}, recent: [] };
}

/** Defensive read: storage can be old, partial or hand-edited. */
export function normalizeWhiteboardLearnerMemory(raw: unknown): WhiteboardLearnerMemory {
  if (!raw || typeof raw !== "object") return emptyWhiteboardLearnerMemory();
  const record = raw as Record<string, unknown>;
  const skills: Record<string, LearnerSkillStat> = {};

  if (record.skills && typeof record.skills === "object" && !Array.isArray(record.skills)) {
    for (const rawStat of Object.values(record.skills as Record<string, unknown>)) {
      if (!rawStat || typeof rawStat !== "object") continue;
      const stat = rawStat as Record<string, unknown>;
      const label = cleanText(stat.label, 60);
      if (!label) continue;
      const subject = cleanSubject(stat.subject);
      const correct = cleanCount(stat.correct);
      const incorrect = cleanCount(stat.incorrect);
      if (!correct && !incorrect) continue;
      const key = skillKey(label, subject);
      const prior = skills[key];
      if (prior) {
        prior.correct = Math.min(10_000, prior.correct + correct);
        prior.incorrect = Math.min(10_000, prior.incorrect + incorrect);
        prior.lastAt = Math.max(prior.lastAt, cleanTimestamp(stat.lastAt));
      } else {
        skills[key] = {
          label,
          subject,
          correct,
          incorrect,
          lastAt: cleanTimestamp(stat.lastAt),
        };
      }
    }
  }

  const recentByKey = new Map<string, LearnerLessonNote>();
  if (Array.isArray(record.recent)) {
    for (const rawNote of record.recent) {
      if (!rawNote || typeof rawNote !== "object") continue;
      const note = rawNote as Record<string, unknown>;
      const title = cleanText(note.title, 72);
      if (!title) continue;
      const parsed: LearnerLessonNote = {
        title,
        subject: cleanSubject(note.subject),
        mode: cleanMode(note.mode),
        at: cleanTimestamp(note.at),
      };
      const key = lessonKey(parsed.title, parsed.subject);
      const prior = recentByKey.get(key);
      if (!prior || parsed.at > prior.at) recentByKey.set(key, parsed);
    }
  }
  const recent = [...recentByKey.values()];

  return pruneMemory({ version: 1, skills, recent });
}

export function rememberWhiteboardLesson(
  memory: WhiteboardLearnerMemory,
  input: LessonMemoryInput,
): WhiteboardLearnerMemory {
  const base = normalizeWhiteboardLearnerMemory(memory);
  const title = cleanText(input.title, 72);
  if (!title) return base;
  const subject = cleanSubject(input.subject);
  return pruneMemory({
    ...base,
    recent: upsertRecent(base.recent, {
      title,
      subject,
      mode: cleanMode(input.mode),
      at: cleanTimestamp(input.at) || Date.now(),
    }),
  });
}

export function recordWhiteboardCheckpoint(
  memory: WhiteboardLearnerMemory,
  input: CheckpointMemoryInput,
): WhiteboardLearnerMemory {
  const base = normalizeWhiteboardLearnerMemory(memory);
  const at = cleanTimestamp(input.at) || Date.now();
  const lessonTitle = cleanText(input.lessonTitle, 72);
  const skill = cleanText(input.skill, 60) || lessonTitle || "Checkpoint skill";
  const subject = cleanSubject(input.subject);
  const key = skillKey(skill, subject);
  const prior = base.skills[key];
  const skills = {
    ...base.skills,
    [key]: {
      label: skill,
      subject,
      correct: Math.min(10_000, (prior?.correct ?? 0) + (input.correct ? 1 : 0)),
      incorrect: Math.min(10_000, (prior?.incorrect ?? 0) + (input.correct ? 0 : 1)),
      lastAt: at,
    },
  };

  const recent = lessonTitle
    ? upsertRecent(base.recent, {
        title: lessonTitle,
        subject,
        mode: cleanMode(input.mode),
        at,
      })
    : base.recent;

  return pruneMemory({ version: 1, skills, recent });
}

/**
 * Compact background handed to the model on every turn. Weak or unverified
 * skills come first; the block stays short and never contains raw answers.
 */
export function buildLearnerMemoryBlock(
  memory: WhiteboardLearnerMemory | null | undefined,
): string {
  const clean = normalizeWhiteboardLearnerMemory(memory);
  const skills = Object.values(clean.skills);
  if (!skills.length && !clean.recent.length) return "";

  const lines: string[] = [];
  if (skills.length) {
    const ranked = [...skills].sort((a, b) => {
      const aRate = a.correct / Math.max(1, a.correct + a.incorrect);
      const bRate = b.correct / Math.max(1, b.correct + b.incorrect);
      const aWeak = a.incorrect > 0 || a.correct === 0;
      const bWeak = b.incorrect > 0 || b.correct === 0;
      return Number(bWeak) - Number(aWeak) || aRate - bRate || b.lastAt - a.lastAt;
    });
    const summary = ranked.slice(0, 5).map((skill) => {
      const total = skill.correct + skill.incorrect;
      const where = skill.subject ? ` (${skill.subject})` : "";
      const status =
        skill.correct === 0
          ? "not yet correct"
          : skill.incorrect > 0
            ? "needs reinforcement"
            : "secure so far";
      return `${skill.label}${where}: ${skill.correct}/${total} correct, ${status}`;
    });
    lines.push(`Checkpoint record: ${summary.join("; ")}.`);

    const focus = ranked
      .filter((skill) => skill.incorrect > 0 || skill.correct === 0)
      .slice(0, 3)
      .map((skill) => skill.label);
    if (focus.length) {
      lines.push(`Recheck with a fresh example when relevant: ${focus.join("; ")}.`);
    }
  }
  if (clean.recent.length) {
    lines.push(
      `Recently studied: ${clean.recent
        .slice(0, 4)
        .map((lesson) => `${lesson.title}${lesson.subject ? ` (${lesson.subject})` : ""}`)
        .join("; ")}.`,
    );
  }
  return lines.join("\n");
}

/**
 * Finds the first checkpoint the student got wrong or skipped so the recap
 * and the next lesson can repair that exact gap before moving on.
 */
export function findWeakCheckpoint(
  session: WhiteboardSession | null | undefined,
): WeakCheckpoint | null {
  const questions = session?.board?.questions ?? [];
  let skipped: WeakCheckpoint | null = null;

  for (const question of questions) {
    const state = session?.checkpointState?.[question.id];
    if (state === "correct") continue;

    const shortAnswer = question.kind === "short_answer";
    const selected = session?.answers?.[question.id];
    const typed = session?.answerText?.[question.id]?.trim() ?? "";
    const answered = shortAnswer ? typed.length > 0 : Number.isInteger(selected);
    const isCorrect = Number.isInteger(selected) && selected === question.correctIndex;
    const label = cleanText(question.skill, 60) || cleanText(question.prompt, 80);

    if (state === "incorrect" || (state !== "skipped" && answered && !isCorrect)) {
      const chosen = shortAnswer
        ? typed
        : typeof selected === "number"
          ? question.options[selected] ?? ""
          : "";
      const correctAnswer = shortAnswer
        ? (question.acceptedAnswers ?? []).join(" or ")
        : question.options[question.correctIndex] ?? "";
      return {
        question,
        status: "incorrect",
        label,
        chosen: cleanText(chosen, 100),
        correctAnswer: cleanText(correctAnswer, 100),
      };
    }
    if (state === "skipped" && !skipped) {
      skipped = { question, status: "skipped", label };
    }
  }

  return skipped;
}

/**
 * Prompt for student-paced continuation. When the last checkpoint exposed a
 * gap, the next chapter opens by repairing it instead of marching forward.
 */
export function buildContinueLessonPrompt(session: WhiteboardSession): string {
  const progress = resolveWhiteboardFocusProgress(
    {
      syllabusTopics: session.settings?.syllabusTopics,
      pastQuestionYears: session.settings?.pastQuestionYears,
      verifiedQuestions: session.settings?.pastQuestionQueue,
    },
    session.settings?.focusCompleted,
    { advancing: true, hasBoard: Boolean(session.board?.steps.length) },
  );
  const active = progress.active;
  const hasFocus = progress.total > 0;
  const nextClause = active
    ? active.kind === "topic"
      ? `continue with the next selected syllabus topic ONLY: "${active.title}". Teach one complete chapter on "${active.title}" with a worked example and the exam trap; do not cover later selected items yet.`
      : active.kind === "question"
        ? `continue with the next verified ${active.year} past question ONLY (question ${active.questionNumber} of ${active.questionCount}). Teach that exact question-bank record from the current focus block, show the worked solution and exam trap, and never invent or swap in another recalled question or official answer key. Do not cover later selected items yet.`
        : `continue with the next selected past-question year ONLY: ${active.year} as original exam-style practice. Create ONE original exam-style question matched to ${active.year}'s style and difficulty, show the worked solution and exam trap, and never claim it is an actual ${active.year} paper or invent a recalled question or answer key. Do not cover later selected items yet.`
    : `continue with the next high-yield idea that builds on this lesson without repeating what is already on the board.${
        hasFocus ? " All selected focus items have been taught; do not repeat them." : ""
      }`;
  const capitalized = nextClause.charAt(0).toUpperCase() + nextClause.slice(1);
  const base = active
    ? `Keep teaching. ${capitalized}`
    : `Keep teaching. ${capitalized} Put the next idea, a worked example and the exam trap on the board, then explain it.`;
  const weak = findWeakCheckpoint(session);
  if (!weak) return base;

  const prompt = cleanText(weak.question.prompt, 140);
  if (weak.status === "skipped") {
    return `Keep teaching. Before moving on, revisit the checkpoint I skipped: "${prompt}". Reteach the idea behind it with one fresh example and one new check question, then ${nextClause}`;
  }

  const explanation = cleanText(weak.question.explanation, 140);
  const chosen = weak.chosen || "(no answer)";
  const correct = weak.correctAnswer || "(see explanation)";
  return `Keep teaching. Before moving on, repair the checkpoint I got wrong: "${prompt}". I answered "${chosen}"; the correct answer is "${correct}".${explanation ? ` The board's explanation was: "${explanation}".` : ""} Name my misconception, reteach it with one fresh example and one new check question, then ${nextClause}`;
}
