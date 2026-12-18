import { Capacitor } from "@capacitor/core";
import type { ExamProgramId } from "@/lib/exam-program";
import { GROUP_INVITE_PUBLIC_HOST } from "@/lib/group-invite";
import { hasGradableObjectiveAnswer } from "@/lib/answer-scoring";
import { filterObjectiveQuizQuestions } from "@/lib/quiz-question-filter";
import { SUBJECT_INFO, type Question, type Subject } from "@/types/question";
import { JAMB_SUBJECT_INFO, type JambSubject } from "@/lib/jamb-config";
import { supabase } from "@/integrations/supabase/client";

export const SHARED_QUIZ_MESSAGE_TYPE = "shared_quiz";
export const SHARED_QUIZ_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;
export const SHARED_QUIZ_PUBLIC_PATH = "/shared-quiz";

export interface SharedQuizOwner {
  id: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface SharedQuizOption {
  label: string;
  text: string;
}

export interface SharedQuizQuestionSnapshot {
  id: string;
  sequence: number;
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
  examProgramId: ExamProgramId;
  subject: string;
  subjectLabel: string;
  title: string;
  durationMinutes: number | null;
  createdAt: string;
  owner: SharedQuizOwner;
  questions: SharedQuizQuestionSnapshot[];
}

export interface SharedQuizQuestionInput {
  id?: string;
  prompt: string;
  options: SharedQuizOption[];
  correctAnswer: string;
  explanation?: string | null;
  explanationImages?: string[];
  imageUrl?: string | null;
  imageUrls?: string[];
  imagePosition?: string | null;
  topic?: string | null;
  year?: number | null;
  sourceReference?: string | null;
}

export interface SharedQuizQuestionPublic {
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

export interface SharedQuizReviewQuestion extends SharedQuizQuestionPublic {
  selected_option: string | null;
  correct_answer: string;
  is_correct: boolean;
  explanation: string | null;
  explanation_images: string[];
}

export interface SharedQuizMeta {
  id: string;
  share_token: string;
  owner_id: string;
  exam_program_id: ExamProgramId;
  subject: string;
  subject_label: string;
  title: string;
  duration_minutes: number | null;
  question_count: number;
  created_at: string;
  is_closed: boolean;
  closed_at: string | null;
  archived_at: string | null;
  owner: SharedQuizOwner;
}

export interface SharedQuizAttemptState {
  id: string;
  status: "in_progress" | "submitted" | "expired";
  started_at: string;
  expires_at: string | null;
  submitted_at: string | null;
}

export interface SharedQuizAttemptSummary extends SharedQuizAttemptState {
  answered_count: number;
  result: SharedQuizResult | null;
}

export interface SharedQuizLoadResult {
  quiz: SharedQuizMeta;
  viewer_attempt: SharedQuizAttemptSummary | null;
  server_now: string;
}

export interface SharedQuizAttemptPayload {
  quiz: SharedQuizMeta;
  attempt: SharedQuizAttemptState;
  answers: Record<string, string>;
  questions?: SharedQuizQuestionPublic[];
  result?: SharedQuizResult | null;
  review?: SharedQuizReviewQuestion[];
  server_now: string;
  idempotent_replay?: boolean;
}

export interface SharedQuizSaveResult {
  saved: boolean;
  sequence?: number;
  saved_at?: string;
  expired?: boolean;
  attempt?: SharedQuizAttemptState;
  result?: SharedQuizResult | null;
  review?: SharedQuizReviewQuestion[];
  server_now?: string;
}

export interface SharedQuizAttendeeResult {
  id: string;
  attendee_id: string;
  display_name: string;
  avatar_url: string | null;
  status: "in_progress" | "submitted" | "expired";
  started_at: string;
  expires_at: string | null;
  submitted_at: string | null;
  answered_count: number;
  total_questions: number;
  result: SharedQuizResult | null;
  score: number | null;
}

export interface SharedQuizQuestionStat {
  sequence: number;
  id: string;
  prompt: string;
  topic: string | null;
  year: number | null;
  correct_answer: string;
  answered: number;
  correct: number;
  wrong: number;
  accuracy: number | null;
}

export interface SharedQuizResultsSummary {
  total_attempts: number;
  submitted: number;
  in_progress: number;
  average_score: number | null;
  highest_score: number | null;
}

export interface SharedQuizResultsPayload {
  quiz: SharedQuizMeta;
  summary: SharedQuizResultsSummary;
  attempts: SharedQuizAttendeeResult[];
  question_stats: SharedQuizQuestionStat[];
  server_now: string;
}

export interface SharedQuizAttemptReviewPayload {
  attempt: SharedQuizAttendeeResult;
  review: SharedQuizReviewQuestion[];
  server_now: string;
}

export interface SharedQuizListItem {
  quiz: SharedQuizMeta;
  summary: SharedQuizResultsSummary;
  last_activity_at: string;
}

export interface SharedQuizListPayload {
  quizzes: SharedQuizListItem[];
  server_now: string;
}

export interface SharedQuizUpdateResult {
  quiz: SharedQuizMeta;
  rotated_token: boolean;
  server_now: string;
}

export interface JambSharedQuizSourceQuestion {
  sequence: number;
  question_id: string;
  question_snapshot: {
    question: string;
    options: SharedQuizOption[];
    imageUrls?: string[];
    year?: number;
  };
  gradable: boolean;
  correct_answer: string | null;
  explanation?: string | null;
  explanation_images?: string[];
  topic?: string | null;
  source_reference?: string | null;
}

function normalizeOptionLabels(options: SharedQuizOption[]): SharedQuizOption[] {
  return options.map((option) => ({
    label: option.label.trim().toUpperCase(),
    text: option.text.trim(),
  }));
}

function makeQuestion(
  input: SharedQuizQuestionInput,
  sequence: number,
): SharedQuizQuestionSnapshot | null {
  const prompt = input.prompt.trim();
  const options = normalizeOptionLabels(input.options);
  const correctAnswer = input.correctAnswer.trim().toUpperCase();
  if (!prompt || !hasGradableObjectiveAnswer(correctAnswer, options)) return null;
  return {
    id: input.id?.trim() || `q-${sequence}`,
    sequence,
    prompt,
    options,
    correctAnswer,
    explanation: input.explanation?.trim() || null,
    explanationImages: (input.explanationImages ?? []).filter(Boolean),
    imageUrl: input.imageUrl?.trim() || null,
    imageUrls: (input.imageUrls ?? []).filter(Boolean),
    imagePosition: input.imagePosition?.trim() || null,
    topic: input.topic?.trim() || null,
    year: Number.isInteger(input.year) ? input.year ?? null : null,
    sourceReference: input.sourceReference?.trim() || null,
  };
}

export function buildSharedQuizSnapshot(input: {
  examProgramId: ExamProgramId;
  subject: string;
  subjectLabel: string;
  title?: string;
  durationMinutes?: number | null;
  owner: SharedQuizOwner;
  questions: SharedQuizQuestionInput[];
}): SharedQuizSnapshot {
  const questions = input.questions
    .map((question, index) => makeQuestion(question, index + 1))
    .filter((question): question is SharedQuizQuestionSnapshot => Boolean(question))
    .map((question, index) => ({ ...question, sequence: index + 1 }));
  const subjectLabel = input.subjectLabel.trim() || input.subject;
  const fallbackTitle = `${subjectLabel} CBT Practice`;
  const title = (input.title?.trim() || fallbackTitle).slice(0, 160);
  const durationValue = Number(input.durationMinutes);
  const durationMinutes = Number.isInteger(durationValue) && durationValue >= 1 && durationValue <= 240
    ? durationValue
    : null;
  return {
    version: 1,
    examProgramId: input.examProgramId,
    subject: input.subject,
    subjectLabel,
    title,
    durationMinutes,
    createdAt: new Date().toISOString(),
    owner: input.owner,
    questions,
  };
}

/**
 * Builds a shareable CBT snapshot from the exact objective Quick Quiz the
 * learner just completed. Ungradable items are left out so every recipient
 * receives a fair, fully scoreable exam.
 */
export function buildJupebQuizSnapshot(input: {
  questions: Question[];
  subject?: Subject | null;
  subjectLabel?: string;
  title?: string;
  durationMinutes?: number | null;
  owner: SharedQuizOwner;
}): SharedQuizSnapshot {
  const eligible = filterObjectiveQuizQuestions(input.questions).filter((question) =>
    hasGradableObjectiveAnswer(question.correctAnswer, question.options),
  );
  const subjects = [...new Set(eligible.map((question) => question.subject))];
  const resolvedSubject = input.subject ?? (subjects.length === 1 ? subjects[0] : null);
  const subject = resolvedSubject ?? (subjects.length > 1 ? "mixed" : "physics");
  const subjectLabel = input.subjectLabel?.trim() ||
    (resolvedSubject
      ? SUBJECT_INFO[resolvedSubject].name
      : subjects.length > 1
        ? "Mixed subjects"
        : "Quick Quiz");
  const questions = eligible.map((question, index): SharedQuizQuestionInput => ({
    id: question.id,
    prompt: question.question,
    options: question.options ?? [],
    correctAnswer: question.correctAnswer,
    explanation: question.explanation ?? null,
    imageUrl: question.imageUrl ?? null,
    imageUrls: question.imageUrls ?? [],
    imagePosition: question.imagePosition ?? null,
    topic: question.topic ?? null,
    year: question.year ?? null,
  }));
  return buildSharedQuizSnapshot({
    examProgramId: "jupeb",
    subject,
    subjectLabel,
    title: input.title?.trim() || `${subjectLabel} Quick Quiz · ${questions.length} questions`,
    durationMinutes: input.durationMinutes ?? null,
    owner: input.owner,
    questions,
  });
}

/**
 * Builds a JAMB CBT burst/practice snapshot from the submitted answer review.
 * Only questions with an independently reviewed key are included.
 */
export function buildJambQuizSnapshot(input: {
  questions: JambSharedQuizSourceQuestion[];
  subject: string;
  subjectLabel?: string;
  title?: string;
  durationMinutes?: number | null;
  owner: SharedQuizOwner;
}): SharedQuizSnapshot {
  const subjectLabel = input.subjectLabel?.trim() ||
    (JAMB_SUBJECT_INFO as Record<string, { label?: string }>)[input.subject]?.label ||
    input.subject;
  const eligible = input.questions.filter((question) => {
    if (!question.gradable || !question.correct_answer) return false;
    const snapshot = question.question_snapshot;
    return Boolean(snapshot?.question?.trim()) &&
      hasGradableObjectiveAnswer(question.correct_answer, snapshot.options);
  });
  const questions = eligible.map((question, index): SharedQuizQuestionInput => ({
    id: question.question_id || `jamb-${question.sequence || index + 1}`,
    prompt: question.question_snapshot.question,
    options: question.question_snapshot.options,
    correctAnswer: question.correct_answer ?? "",
    explanation: question.explanation ?? null,
    explanationImages: question.explanation_images ?? [],
    imageUrls: question.question_snapshot.imageUrls ?? [],
    year: question.question_snapshot.year ?? null,
    topic: question.topic ?? null,
    sourceReference: question.source_reference ?? null,
  }));
  return buildSharedQuizSnapshot({
    examProgramId: "jamb",
    subject: input.subject,
    subjectLabel,
    title: input.title?.trim() || `${subjectLabel} JAMB CBT Practice · ${questions.length} questions`,
    durationMinutes: input.durationMinutes ?? null,
    owner: input.owner,
    questions,
  });
}

async function callSharedQuiz<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("shared-quizzes", { body });
  if (error) {
    let message = error.message || "The shared quiz request failed.";
    try {
      const context = (error as { context?: Response }).context;
      if (context && typeof context.json === "function") {
        const payload = await context.json() as { error?: unknown };
        if (typeof payload?.error === "string" && payload.error.trim()) {
          message = payload.error.trim();
        }
      }
    } catch {
      // Keep the original FunctionsHttpError message.
    }
    throw new Error(message);
  }
  const payload = data as { error?: unknown } | null;
  if (payload && typeof payload.error === "string" && payload.error.trim()) {
    throw new Error(payload.error.trim());
  }
  return data as T;
}

export async function createSharedQuiz(
  snapshot: SharedQuizSnapshot,
): Promise<SharedQuizMeta> {
  const result = await callSharedQuiz<{ quiz: SharedQuizMeta }>({
    action: "create",
    snapshot,
  });
  return result.quiz;
}

export interface CreateCustomSharedQuizInput {
  examProgramId: ExamProgramId;
  /** Empty means every subject for the programme (a mixed paper). */
  subjects: string[];
  /** Empty means every past-question year. */
  years: number[];
  questionCount: number;
  durationMinutes: number | null;
  title?: string;
}

/**
 * Ask the server to build and store a shared CBT straight from the reviewed
 * question bank, so a sharer never has to sit the CBT before sending it.
 */
export async function createCustomSharedQuiz(
  input: CreateCustomSharedQuizInput,
): Promise<SharedQuizMeta> {
  const result = await callSharedQuiz<{ quiz: SharedQuizMeta }>({
    action: "create-custom",
    exam_program_id: input.examProgramId,
    subjects: input.subjects,
    years: input.years,
    question_count: input.questionCount,
    duration_minutes: input.durationMinutes,
    ...(input.title?.trim() ? { title: input.title.trim() } : {}),
  });
  return result.quiz;
}

export async function loadSharedQuiz(input: {
  token?: string;
  quizId?: string;
}): Promise<SharedQuizLoadResult> {
  const safeToken = input.token ? normalizeSharedQuizToken(input.token) : null;
  if (input.token && !safeToken) throw new Error("This shared quiz link is invalid.");
  return callSharedQuiz<SharedQuizLoadResult>({
    action: "load",
    ...(safeToken ? { token: safeToken } : {}),
    ...(input.quizId ? { quiz_id: input.quizId } : {}),
  });
}

export async function startSharedQuiz(input: {
  token?: string;
  quizId?: string;
}): Promise<SharedQuizAttemptPayload> {
  const safeToken = input.token ? normalizeSharedQuizToken(input.token) : null;
  if (input.token && !safeToken) throw new Error("This shared quiz link is invalid.");
  return callSharedQuiz<SharedQuizAttemptPayload>({
    action: "start",
    ...(safeToken ? { token: safeToken } : {}),
    ...(input.quizId ? { quiz_id: input.quizId } : {}),
  });
}

export async function saveSharedQuizAnswer(input: {
  attemptId: string;
  sequence: number;
  selectedOption: string | null;
}): Promise<SharedQuizSaveResult> {
  return callSharedQuiz<SharedQuizSaveResult>({
    action: "save-answer",
    attempt_id: input.attemptId,
    sequence: input.sequence,
    selected_option: input.selectedOption,
  });
}

export async function submitSharedQuiz(input: {
  attemptId: string;
  answers?: Record<string, string>;
}): Promise<SharedQuizAttemptPayload> {
  return callSharedQuiz<SharedQuizAttemptPayload>({
    action: "submit",
    attempt_id: input.attemptId,
    ...(input.answers ? { answers: input.answers } : {}),
  });
}

export function configureSharedQuizSnapshot(
  snapshot: SharedQuizSnapshot,
  options: {
    title?: string;
    durationMinutes?: number | null;
    selectedSequences?: number[] | null;
  },
): SharedQuizSnapshot {
  const title = (options.title?.trim() || snapshot.title).slice(0, 160);
  const hasDuration = options.durationMinutes !== undefined && options.durationMinutes !== null;
  const rawDuration = Number(options.durationMinutes);
  const durationMinutes = hasDuration && Number.isInteger(rawDuration) && rawDuration >= 1 && rawDuration <= 240
    ? rawDuration
    : null;
  const selected = options.selectedSequences
    ? new Set(options.selectedSequences)
    : null;
  const questions = snapshot.questions
    .filter((question) => !selected || selected.has(question.sequence))
    .map((question, index) => ({ ...question, sequence: index + 1 }));
  return {
    ...snapshot,
    title,
    durationMinutes,
    questions,
  };
}

export function buildSharedQuizResultsCsv(input: {
  attempts: SharedQuizAttendeeResult[];
  totalQuestions?: number;
}): string {
  const header = [
    "Learner",
    "Status",
    "Score (%)",
    "Correct",
    "Wrong",
    "Ungraded",
    "Answered",
    "Time spent (seconds)",
    "Started at",
    "Submitted at",
  ];
  const escapeCell = (value: string | number | null | undefined): string => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = input.attempts.map((attempt) => {
    const status = attempt.status === "in_progress"
      ? "In progress"
      : attempt.status === "expired"
        ? "Time up"
        : "Submitted";
    return [
      attempt.display_name,
      status,
      attempt.score ?? "",
      attempt.result?.correct ?? "",
      attempt.result?.wrong ?? "",
      attempt.result?.ungraded ?? "",
      attempt.result?.answered ?? attempt.answered_count,
      attempt.result?.time_spent_seconds ?? "",
      attempt.started_at,
      attempt.submitted_at ?? "",
    ].map(escapeCell).join(",");
  });
  return [header.join(","), ...rows].join("\n");
}

export function formatSharedQuizTimeLimit(durationMinutes: number | null | undefined): string {
  if (!durationMinutes || durationMinutes < 1) return "No time limit";
  if (durationMinutes >= 60) {
    const hours = Math.floor(durationMinutes / 60);
    const minutes = durationMinutes % 60;
    return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${durationMinutes} min`;
}

export async function listMySharedQuizzes(): Promise<SharedQuizListItem[]> {
  const result = await callSharedQuiz<SharedQuizListPayload>({ action: "list-mine" });
  return Array.isArray(result.quizzes) ? result.quizzes : [];
}

export async function updateSharedQuiz(input: {
  quizId: string;
  closed?: boolean;
  archived?: boolean;
  rotateToken?: boolean;
}): Promise<SharedQuizUpdateResult> {
  const body: Record<string, unknown> = {
    action: "update",
    quiz_id: input.quizId,
  };
  if (typeof input.closed === "boolean") body.closed = input.closed;
  if (typeof input.archived === "boolean") body.archived = input.archived;
  if (input.rotateToken === true) body.rotate_token = true;
  return callSharedQuiz<SharedQuizUpdateResult>(body);
}

export async function resetSharedQuizAttempt(input: {
  attemptId: string;
}): Promise<{ reset: boolean; attempt_id: string; quiz: SharedQuizMeta; server_now: string }> {
  return callSharedQuiz({
    action: "reset-attempt",
    attempt_id: input.attemptId,
  });
}

export async function getSharedQuizResults(input: {
  quizId?: string;
  token?: string;
}): Promise<SharedQuizResultsPayload> {
  const safeToken = input.token ? normalizeSharedQuizToken(input.token) : null;
  if (input.token && !safeToken) throw new Error("This shared quiz link is invalid.");
  return callSharedQuiz<SharedQuizResultsPayload>({
    action: "results",
    ...(input.quizId ? { quiz_id: input.quizId } : {}),
    ...(safeToken ? { token: safeToken } : {}),
  });
}

export async function getSharedQuizAttemptReview(input: {
  quizId?: string;
  token?: string;
  attemptId: string;
}): Promise<SharedQuizAttemptReviewPayload> {
  const safeToken = input.token ? normalizeSharedQuizToken(input.token) : null;
  if (input.token && !safeToken) throw new Error("This shared quiz link is invalid.");
  return callSharedQuiz<SharedQuizAttemptReviewPayload>({
    action: "attempt-review",
    attempt_id: input.attemptId,
    ...(input.quizId ? { quiz_id: input.quizId } : {}),
    ...(safeToken ? { token: safeToken } : {}),
  });
}

export function normalizeSharedQuizToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim().toLowerCase();
  return SHARED_QUIZ_TOKEN_PATTERN.test(token) ? token : null;
}

export function buildSharedQuizPath(token: string): string {
  const safeToken = normalizeSharedQuizToken(token);
  return safeToken ? `${SHARED_QUIZ_PUBLIC_PATH}/${safeToken}` : SHARED_QUIZ_PUBLIC_PATH;
}

export function resolveSharedQuizOrigin(explicitOrigin?: string): string {
  const configured =
    (typeof explicitOrigin === "string" && explicitOrigin.trim()) ||
    import.meta.env.VITE_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  if (typeof window === "undefined" || Capacitor.isNativePlatform()) {
    return `https://${GROUP_INVITE_PUBLIC_HOST}`;
  }
  return window.location.origin.replace(/\/+$/, "");
}

export function buildSharedQuizUrl(
  token: string,
  options: { origin?: string; conversationId?: string; groupInviteToken?: string } = {},
): string {
  const origin = resolveSharedQuizOrigin(options.origin);
  const path = buildSharedQuizPath(token);
  const params = new URLSearchParams();
  if (options.conversationId) params.set("conversation", options.conversationId);
  if (options.groupInviteToken) params.set("group_invite", options.groupInviteToken);
  const query = params.toString();
  return `${origin}${path}${query ? `?${query}` : ""}`;
}

export function buildSharedQuizAppUrl(
  token: string,
  scheme = "com.rutex.jupebmaster",
  context: { conversationId?: string; groupInviteToken?: string } = {},
): string {
  const safeToken = normalizeSharedQuizToken(token);
  const cleanScheme = typeof scheme === "string" ? scheme.trim().replace(/:$/, "") : "";
  if (!safeToken || !cleanScheme) return "";
  const params = new URLSearchParams();
  if (context.conversationId) params.set("conversation", context.conversationId);
  if (context.groupInviteToken) params.set("group_invite", context.groupInviteToken);
  const query = params.toString();
  return `${cleanScheme}://shared-quiz/${safeToken}${query ? `?${query}` : ""}`;
}
