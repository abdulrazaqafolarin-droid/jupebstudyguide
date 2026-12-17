/**
 * Pure validation, sanitisation and grading logic for shared CBT/quiz
 * practices. Kept free of Deno APIs so it can be unit-tested from the app.
 */

export type SharedQuizProgram = "jupeb" | "jamb";

export interface SharedQuizOption {
  label: string;
  text: string;
}

export interface SharedQuizOwner {
  id: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface SharedQuizQuestionSnapshot {
  sequence: number;
  id: string;
  prompt: string;
  options: SharedQuizOption[];
  correctAnswer: string;
  explanation: string | null;
  explanationImages: string[];
  imageUrl: string | null;
  imageUrls: string[];
  imagePosition: string | null;
  topic: string | null;
  year: number | null;
  sourceReference: string | null;
}

export interface SharedQuizSnapshot {
  version: 1;
  examProgramId: SharedQuizProgram;
  subject: string;
  subjectLabel: string;
  title: string;
  durationMinutes: number | null;
  createdAt: string;
  owner: SharedQuizOwner;
  questions: SharedQuizQuestionSnapshot[];
}

export interface SharedQuizPublicQuestion {
  sequence: number;
  id: string;
  prompt: string;
  options: SharedQuizOption[];
  imageUrl: string | null;
  imageUrls: string[];
  imagePosition: string | null;
  topic: string | null;
  year: number | null;
  sourceReference: string | null;
}

export interface SharedQuizResult {
  score: number | null;
  correct: number;
  wrong: number;
  ungraded: number;
  total: number;
  gradable: number;
  answered: number;
  time_spent_seconds: number;
}

export interface SharedQuizReviewQuestion extends SharedQuizPublicQuestion {
  selected_option: string | null;
  correct_answer: string;
  is_correct: boolean;
  explanation: string | null;
  explanation_images: string[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function cleanNullableText(value: unknown, maxLength: number): string | null {
  const text = cleanText(value, maxLength);
  return text || null;
}

function cleanImageList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const output: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const url = entry.trim();
    if (!url || url.length > 10000 || seen.has(url)) continue;
    seen.add(url);
    output.push(url);
    if (output.length >= 8) break;
  }
  return output;
}

function normalizeOptions(raw: unknown, sequence: number): SharedQuizOption[] {
  if (!Array.isArray(raw)) throw new Error(`Question ${sequence} is missing its options.`);
  const options = raw.flatMap((entry): SharedQuizOption[] => {
    const record = asRecord(entry);
    if (!record) return [];
    const label = cleanText(record.label, 2).toUpperCase();
    const text = cleanText(record.text, 4000);
    if (!/^[A-E]$/.test(label) || !text) return [];
    return [{ label, text }];
  });
  if (options.length !== raw.length) {
    throw new Error(`Question ${sequence} has an invalid option.`);
  }
  if (options.length !== 4 && options.length !== 5) {
    throw new Error(`Question ${sequence} must have four or five options.`);
  }
  const labels = options.map((option) => option.label);
  if (new Set(labels).size !== labels.length) {
    throw new Error(`Question ${sequence} has duplicate option labels.`);
  }
  const expected = options.length === 4 ? ["A", "B", "C", "D"] : ["A", "B", "C", "D", "E"];
  if (expected.some((label) => !labels.includes(label))) {
    throw new Error(`Question ${sequence} must use options A–${expected[expected.length - 1]}.`);
  }
  return options;
}

/**
 * Build the immutable, server-owned snapshot from a client payload. The owner
 * is always resolved by the server, never trusted from the request.
 */
export function buildCanonicalSharedQuiz(
  rawSnapshot: unknown,
  owner: SharedQuizOwner,
  now = new Date(),
): SharedQuizSnapshot {
  const raw = asRecord(rawSnapshot);
  if (!raw) throw new Error("The quiz snapshot is missing.");

  const examProgramId = raw.examProgramId;
  if (examProgramId !== "jupeb" && examProgramId !== "jamb") {
    throw new Error("Unsupported exam programme for this quiz.");
  }

  const subject = cleanText(raw.subject, 80);
  if (!subject) throw new Error("The quiz subject is required.");
  const subjectLabel = cleanText(raw.subjectLabel, 80) || subject;
  const title = cleanText(raw.title, 160) || `${subjectLabel} CBT Practice`;

  let durationMinutes: number | null = null;
  if (raw.durationMinutes !== null && raw.durationMinutes !== undefined && raw.durationMinutes !== "") {
    const parsedDuration = Number(raw.durationMinutes);
    if (!Number.isInteger(parsedDuration) || parsedDuration < 1 || parsedDuration > 240) {
      throw new Error("The quiz timer must be between 1 and 240 minutes.");
    }
    durationMinutes = parsedDuration;
  }

  if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
    throw new Error("Add at least one gradable question before sharing.");
  }
  if (raw.questions.length > 200) {
    throw new Error("A shared quiz can contain at most 200 questions.");
  }

  const usedIds = new Set<string>();
  const questions = raw.questions.map((entry, index): SharedQuizQuestionSnapshot => {
    const sequence = index + 1;
    const question = asRecord(entry);
    if (!question) throw new Error(`Question ${sequence} is malformed.`);

    const prompt = cleanText(question.prompt, 12000);
    if (!prompt) throw new Error(`Question ${sequence} is missing its text.`);

    const options = normalizeOptions(question.options, sequence);
    const correctAnswer = cleanText(question.correctAnswer, 2).toUpperCase();
    if (!options.some((option) => option.label === correctAnswer)) {
      throw new Error(`Question ${sequence} needs a valid answer key before it can be shared.`);
    }

    const explanation = cleanNullableText(question.explanation, 40000);
    const imageUrls = cleanImageList(question.imageUrls);
    const imageUrl = cleanNullableText(question.imageUrl, 10000);
    const explanationImages = cleanImageList(question.explanationImages);
    const yearNumber = Number(question.year);
    const year = Number.isInteger(yearNumber) && yearNumber > 0 ? yearNumber : null;

    let id = cleanText(question.id, 128) || `q-${sequence}`;
    if (usedIds.has(id)) id = `${id}-${sequence}`;
    usedIds.add(id);

    return {
      sequence,
      id,
      prompt,
      options,
      correctAnswer,
      explanation,
      explanationImages,
      imageUrl,
      imageUrls,
      imagePosition: cleanNullableText(question.imagePosition, 80),
      topic: cleanNullableText(question.topic, 200),
      year,
      sourceReference: cleanNullableText(question.sourceReference, 400),
    };
  });

  return {
    version: 1,
    examProgramId,
    subject,
    subjectLabel,
    title,
    durationMinutes,
    createdAt: now.toISOString(),
    owner: {
      id: owner.id,
      displayName: cleanNullableText(owner.displayName, 120),
      avatarUrl: cleanNullableText(owner.avatarUrl, 10000),
    },
    questions,
  };
}

export function sanitizePublicQuestions(snapshot: SharedQuizSnapshot): SharedQuizPublicQuestion[] {
  return snapshot.questions.map((question) => ({
    sequence: question.sequence,
    id: question.id,
    prompt: question.prompt,
    options: question.options,
    imageUrl: question.imageUrl,
    imageUrls: question.imageUrls,
    imagePosition: question.imagePosition,
    topic: question.topic,
    year: question.year,
    sourceReference: question.sourceReference,
  }));
}

export function answerOptionsForQuestion(
  question: SharedQuizQuestionSnapshot,
  rawSelection: unknown,
): string | null {
  if (rawSelection === null || rawSelection === undefined) return null;
  const label = String(rawSelection).trim().toUpperCase();
  if (!label) return null;
  if (!question.options.some((option) => option.label === label)) {
    throw new Error("Selected option is not part of this question.");
  }
  return label;
}

/** Keeps only valid sequence/option pairs from a client answer map. */
export function sanitizeAnswerMap(
  snapshot: SharedQuizSnapshot,
  rawAnswers: unknown,
): Record<string, string> {
  const raw = asRecord(rawAnswers);
  if (!raw) return {};
  const questionBySequence = new Map(snapshot.questions.map((question) => [question.sequence, question]));
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === null || value === undefined) continue;
    const sequence = Number(key);
    if (!Number.isInteger(sequence)) continue;
    const question = questionBySequence.get(sequence);
    if (!question) continue;
    const label = String(value).trim().toUpperCase();
    if (!question.options.some((option) => option.label === label)) continue;
    clean[String(sequence)] = label;
  }
  return clean;
}

export function gradeSharedQuiz(
  snapshot: SharedQuizSnapshot,
  answers: Record<string, string>,
  timeSpentSeconds: number,
): { result: SharedQuizResult; review: SharedQuizReviewQuestion[] } {
  const cleanAnswers = sanitizeAnswerMap(snapshot, answers);
  let correct = 0;
  let wrong = 0;
  let answered = 0;

  const review = snapshot.questions.map((question): SharedQuizReviewQuestion => {
    const selected = cleanAnswers[String(question.sequence)] ?? null;
    const isCorrect = selected === question.correctAnswer;
    if (selected) answered += 1;
    if (isCorrect) correct += 1;
    else wrong += 1;
    return {
      sequence: question.sequence,
      id: question.id,
      prompt: question.prompt,
      options: question.options,
      imageUrl: question.imageUrl,
      imageUrls: question.imageUrls,
      imagePosition: question.imagePosition,
      topic: question.topic,
      year: question.year,
      sourceReference: question.sourceReference,
      selected_option: selected,
      correct_answer: question.correctAnswer,
      is_correct: isCorrect,
      explanation: question.explanation,
      explanation_images: question.explanationImages,
    };
  });

  const gradable = correct + wrong;
  const total = snapshot.questions.length;
  const safeTime = Math.max(0, Math.round(Number.isFinite(timeSpentSeconds) ? timeSpentSeconds : 0));
  const result: SharedQuizResult = {
    score: gradable > 0 ? Math.round((correct / gradable) * 100) : null,
    correct,
    wrong,
    ungraded: total - gradable,
    total,
    gradable,
    answered,
    time_spent_seconds: safeTime,
  };

  return { result, review };
}
