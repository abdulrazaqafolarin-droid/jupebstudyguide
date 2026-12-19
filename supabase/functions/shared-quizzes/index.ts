import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { CORS_HEADERS } from "../_shared/jamb-http.ts";
import { hasActiveStudyAccess } from "../_shared/exam-access.ts";
import { isJambSubject } from "../_shared/jamb-subjects.ts";
import {
  answerOptionsForQuestion,
  buildCanonicalSharedQuiz,
  buildQuestionStats,
  gradeExpiredSharedQuiz,
  gradeSharedQuiz,
  sanitizeAnswerMap,
  sanitizePublicQuestions,
  type SharedQuizOption,
  type SharedQuizOwner,
  type SharedQuizResult,
  type SharedQuizSnapshot,
} from "../_shared/shared-quiz-core.ts";

type JsonRecord = Record<string, unknown>;

interface QuizRow {
  id: string;
  owner_id: string;
  exam_program_id: string;
  subject: string;
  subject_label: string;
  title: string;
  duration_minutes: number | null;
  question_count: number;
  snapshot: SharedQuizSnapshot;
  share_token: string;
  created_at: string;
  updated_at?: string | null;
  closed_at?: string | null;
  archived_at?: string | null;
}

interface AttemptRow {
  id: string;
  quiz_id: string;
  attendee_id: string;
  status: string;
  started_at: string;
  expires_at: string | null;
  submitted_at: string | null;
  answers: Record<string, string> | null;
  result: SharedQuizResult | null;
  updated_at: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

function reply(body: JsonRecord, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function safeServerClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function readBearer(request: Request): string {
  const authorization = request.headers.get("Authorization") ?? "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

/**
 * Defense in depth: RLS already enforces the active-session check for direct
 * table access, but service-role writes inside this function bypass RLS, so a
 * revoked device holding an unexpired JWT must not keep acting here either.
 * Fails open only on transport errors so a transient RPC hiccup cannot lock
 * everyone out; an explicit `false` rejects the caller.
 */
async function isSessionStillActive(url: string, serviceKey: string, token: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/rest/v1/rpc/current_auth_session_is_active`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return true;
    return (await res.json()) !== false;
  } catch {
    return true;
  }
}

async function readCaller(
  supabase: SupabaseClient,
  request: Request,
  url: string,
  serviceKey: string,
): Promise<{ id: string; user_metadata?: Record<string, unknown>; email?: string | null } | null> {
  const token = readBearer(request);
  if (!token) return null;
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return null;
    if (!(await isSessionStillActive(url, serviceKey, token))) return null;
    return data.user as { id: string; user_metadata?: Record<string, unknown>; email?: string | null };
  } catch {
    return null;
  }
}

async function resolveOwner(
  supabase: SupabaseClient,
  user: { id: string; user_metadata?: Record<string, unknown>; email?: string | null },
): Promise<SharedQuizOwner> {
  const metadata = user.user_metadata ?? {};
  const metadataName =
    (typeof metadata.full_name === "string" && metadata.full_name.trim()) ||
    (typeof metadata.name === "string" && metadata.name.trim()) ||
    (typeof metadata.display_name === "string" && metadata.display_name.trim()) ||
    "";
  const metadataAvatar =
    (typeof metadata.avatar_url === "string" && metadata.avatar_url.trim()) || null;
  let displayName = metadataName || user.email?.split("@")[0] || "Rutex learner";
  let avatarUrl = metadataAvatar;
  try {
    const { data } = await supabase
      .from("profiles")
      .select("display_name, avatar_url")
      .eq("user_id", user.id)
      .maybeSingle();
    if (data) {
      const profile = data as { display_name?: unknown; avatar_url?: unknown };
      if (typeof profile.display_name === "string" && profile.display_name.trim()) {
        displayName = profile.display_name.trim();
      }
      if (typeof profile.avatar_url === "string" && profile.avatar_url.trim()) {
        avatarUrl = profile.avatar_url.trim();
      }
    }
  } catch {
    // Metadata fallback is still useful when the profile read is unavailable.
  }
  return { id: user.id, displayName, avatarUrl };
}

function publicQuizMeta(quiz: QuizRow) {
  const snapshotOwner = quiz.snapshot?.owner;
  return {
    id: quiz.id,
    share_token: quiz.share_token,
    owner_id: quiz.owner_id,
    exam_program_id: quiz.exam_program_id,
    subject: quiz.subject,
    subject_label: quiz.subject_label,
    title: quiz.title,
    duration_minutes: quiz.duration_minutes,
    question_count: quiz.question_count,
    created_at: quiz.created_at,
    is_closed: Boolean(quiz.closed_at),
    closed_at: quiz.closed_at ?? null,
    archived_at: quiz.archived_at ?? null,
    owner: snapshotOwner && typeof snapshotOwner === "object"
      ? {
          id: quiz.owner_id,
          displayName: snapshotOwner.displayName ?? "Rutex learner",
          avatarUrl: snapshotOwner.avatarUrl ?? null,
        }
      : { id: quiz.owner_id, displayName: "Rutex learner", avatarUrl: null },
  };
}

function attemptSummary(attempt: AttemptRow | null | undefined) {
  if (!attempt) return null;
  const answers = attempt.answers && typeof attempt.answers === "object" ? attempt.answers : {};
  return {
    id: attempt.id,
    status: attempt.status,
    started_at: attempt.started_at,
    expires_at: attempt.expires_at,
    submitted_at: attempt.submitted_at,
    answered_count: Object.keys(answers).length,
    result: attempt.result ?? null,
  };
}

async function findQuiz(
  supabase: SupabaseClient,
  body: JsonRecord,
): Promise<QuizRow | null> {
  const rawToken = typeof body.token === "string" ? body.token.trim().toLowerCase() : "";
  const rawQuizId = typeof body.quiz_id === "string" ? body.quiz_id.trim() : "";
  if (rawToken) {
    if (!TOKEN_PATTERN.test(rawToken)) return null;
    const { data, error } = await supabase
      .from("shared_quizzes")
      .select("*")
      .eq("share_token", rawToken)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as QuizRow | null) ?? null;
  }
  if (rawQuizId) {
    if (!UUID_PATTERN.test(rawQuizId)) return null;
    const { data, error } = await supabase
      .from("shared_quizzes")
      .select("*")
      .eq("id", rawQuizId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as QuizRow | null) ?? null;
  }
  return null;
}

async function readAttemptForAttendee(
  supabase: SupabaseClient,
  quizId: string,
  attendeeId: string,
): Promise<AttemptRow | null> {
  const { data, error } = await supabase
    .from("shared_quiz_attempts")
    .select("*")
    .eq("quiz_id", quizId)
    .eq("attendee_id", attendeeId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as AttemptRow | null) ?? null;
}

async function finalizeAttempt(
  supabase: SupabaseClient,
  quiz: QuizRow,
  attempt: AttemptRow,
  requestedStatus: "submitted" | "expired",
): Promise<{ attempt: AttemptRow; result: SharedQuizResult; review: ReturnType<typeof gradeSharedQuiz>["review"] }> {
  const startedMs = new Date(attempt.started_at).getTime();
  const expiresMs = attempt.expires_at ? new Date(attempt.expires_at).getTime() : null;
  const nowMs = Date.now();
  const effectiveEnd = requestedStatus === "expired" && expiresMs !== null
    ? Math.min(nowMs, Math.max(startedMs, expiresMs))
    : nowMs;
  const elapsedSeconds = (effectiveEnd - startedMs) / 1000;
  const { result, review } = gradeSharedQuiz(
    quiz.snapshot,
    attempt.answers ?? {},
    elapsedSeconds,
  );
  const now = new Date().toISOString();
  const submittedAt = requestedStatus === "expired" && expiresMs !== null
    ? new Date(Math.min(nowMs, Math.max(startedMs, expiresMs))).toISOString()
    : now;
  const { data, error } = await supabase
    .from("shared_quiz_attempts")
    .update({
      status: requestedStatus,
      submitted_at: submittedAt,
      result,
      updated_at: now,
    })
    .eq("id", attempt.id)
    .eq("status", "in_progress")
    .select("*")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (data) {
    return { attempt: data as AttemptRow, result, review };
  }
  // Another request may have finished the attempt first. Re-read the stored result.
  const { data: existing, error: existingError } = await supabase
    .from("shared_quiz_attempts")
    .select("*")
    .eq("id", attempt.id)
    .single();
  if (existingError || !existing) throw new Error(existingError?.message ?? "Attempt could not be loaded.");
  const finished = existing as AttemptRow;
  const graded = gradeSharedQuiz(quiz.snapshot, finished.answers ?? {}, elapsedSeconds);
  return { attempt: finished, result: finished.result ?? graded.result, review: graded.review };
}

async function expireIfNeeded(
  supabase: SupabaseClient,
  quiz: QuizRow,
  attempt: AttemptRow,
): Promise<{
  attempt: AttemptRow;
  result: SharedQuizResult | null;
  review?: ReturnType<typeof gradeSharedQuiz>["review"];
}> {
  if (
    attempt.status === "in_progress" &&
    attempt.expires_at &&
    new Date(attempt.expires_at).getTime() <= Date.now()
  ) {
    const finished = await finalizeAttempt(supabase, quiz, attempt, "expired");
    return { attempt: finished.attempt, result: finished.result, review: finished.review };
  }
  return { attempt, result: attempt.result ?? null };
}

function randomShareToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const JUPEB_SUBJECT_CODES = ["physics", "chemistry", "biology", "math"] as const;
const SUBJECT_LABELS: Record<string, string> = {
  physics: "Physics",
  chemistry: "Chemistry",
  biology: "Biology",
  math: "Mathematics",
  use_of_english: "Use of English",
  mathematics: "Mathematics",
  agricultural_science: "Agricultural Science",
  geography: "Geography",
  economics: "Economics",
  commerce: "Commerce",
  accounts: "Accounts",
  government: "Government",
  literature_in_english: "Literature in English",
  history: "History",
  crk: "CRK",
  irk: "IRK",
  fine_arts: "Fine Arts",
  music: "Music",
  french: "French",
  yoruba: "Yoruba",
  igbo: "Igbo",
  hausa: "Hausa",
  arabic: "Arabic",
  home_economics: "Home Economics",
  computer_studies: "Computer Studies",
  physical_education: "Physical Education",
};

function subjectLabelFor(subject: string): string {
  return SUBJECT_LABELS[subject] ?? subject
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function customQuizOptions(raw: unknown): SharedQuizOption[] | null {
  let value = raw;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!Array.isArray(value)) return null;
  const options: SharedQuizOption[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const label = String(item.label ?? "").trim().toUpperCase();
    const text = String(item.text ?? "").trim();
    if (!/^[A-E]$/.test(label) || !text) return null;
    options.push({ label, text });
  }
  return options;
}

function hasGradableOptionSet(options: readonly SharedQuizOption[]): boolean {
  if (options.length !== 4 && options.length !== 5) return false;
  const labels = options.map((option) => option.label);
  if (new Set(labels).size !== labels.length) return false;
  const expected = options.length === 4 ? ["A", "B", "C", "D"] : ["A", "B", "C", "D", "E"];
  return expected.every((label) => labels.includes(label));
}

function parseImageList(raw: unknown): string[] {
  let value = raw;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { value = null; }
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter((url): url is string => typeof url === "string" && url.trim().length > 0)
    .map((url) => url.trim());
}

function rowImageUrls(row: Record<string, unknown>): string[] {
  const urls = parseImageList(row.image_urls);
  if (urls.length === 0 && typeof row.image_url === "string" && row.image_url.trim()) {
    urls.push(row.image_url.trim());
  }
  return urls;
}

function customImageUrl(row: Record<string, unknown>, urls: string[]): string | null {
  return typeof row.image_url === "string" && row.image_url.trim()
    ? row.image_url.trim()
    : urls[0] ?? null;
}

function shuffleRows<T>(values: readonly T[]): T[] {
  const output = [...values];
  const random = new Uint32Array(1);
  for (let index = output.length - 1; index > 0; index -= 1) {
    crypto.getRandomValues(random);
    const swapIndex = random[0] % (index + 1);
    [output[index], output[swapIndex]] = [output[swapIndex], output[index]];
  }
  return output;
}

interface CustomQuestionCandidate {
  id: string;
  subject: string;
  year: number | null;
  prompt: string;
  options: SharedQuizOption[];
  correctAnswer: string;
  explanation: string | null;
  explanationImages: string[];
  imageUrl: string | null;
  imageUrls: string[];
  imagePosition: string | null;
  topic: string | null;
  sourceReference: string | null;
}

async function loadJupebCustomCandidates(
  supabase: SupabaseClient,
  subjects: string[],
  years: number[],
): Promise<CustomQuestionCandidate[]> {
  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    let query = supabase
      .from("study_questions")
      .select("id,subject,year,question,options,correct_answer,explanation,course,image_url,image_urls,image_position")
      .eq("exam_program_id", "jupeb")
      .eq("hidden", false)
      .eq("category", "objective")
      .order("id", { ascending: true });
    if (subjects.length > 0) query = query.in("subject", subjects);
    if (years.length > 0) query = query.in("year", years);
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }

  const candidates: CustomQuestionCandidate[] = [];
  for (const row of rows) {
    const prompt = String(row.question ?? "").trim();
    const options = customQuizOptions(row.options);
    if (!prompt || !options || !hasGradableOptionSet(options)) continue;
    const correctAnswer = String(row.correct_answer ?? "").trim().toUpperCase();
    if (!/^[A-E]$/.test(correctAnswer) || !options.some((option) => option.label === correctAnswer)) continue;
    const imageUrls = rowImageUrls(row);
    const yearValue = Number(row.year);
    candidates.push({
      id: String(row.id ?? ""),
      subject: String(row.subject ?? ""),
      year: Number.isInteger(yearValue) && yearValue > 0 ? yearValue : null,
      prompt,
      options,
      correctAnswer,
      explanation: typeof row.explanation === "string" && row.explanation.trim() ? row.explanation.trim() : null,
      explanationImages: [],
      imageUrl: customImageUrl(row, imageUrls),
      imageUrls,
      imagePosition: typeof row.image_position === "string" && row.image_position.trim()
        ? row.image_position.trim()
        : null,
      topic: typeof row.course === "string" && row.course.trim() ? row.course.trim() : null,
      sourceReference: null,
    });
  }
  return candidates;
}

async function loadJambCustomCandidates(
  supabase: SupabaseClient,
  subjects: string[],
  years: number[],
): Promise<CustomQuestionCandidate[]> {
  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    let query = supabase
      .from("study_questions")
      .select("id,subject,year,question,options,course,image_url,image_urls,explanation_image_urls")
      .eq("exam_program_id", "jamb")
      .eq("review_status", "published")
      .eq("hidden", false)
      .eq("category", "objective")
      .order("id", { ascending: true });
    if (subjects.length > 0) query = query.in("subject", subjects);
    if (years.length > 0) query = query.in("year", years);
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  if (rows.length === 0) return [];

  const keyByQuestion = new Map<string, { correctAnswer: string; explanation: string | null }>();
  const ids = rows.map((row) => String(row.id ?? "")).filter(Boolean);
  for (let index = 0; index < ids.length; index += 200) {
    const chunk = ids.slice(index, index + 200);
    const { data, error } = await supabase
      .from("study_question_answer_keys")
      .select("question_id,correct_answer,explanation")
      .in("question_id", chunk)
      .eq("review_status", "approved");
    if (error) throw new Error(error.message);
    for (const key of (data ?? []) as Array<Record<string, unknown>>) {
      const questionId = String(key.question_id ?? "").trim();
      const correctAnswer = String(key.correct_answer ?? "").trim().toUpperCase();
      if (!questionId || !/^[A-E]$/.test(correctAnswer)) continue;
      keyByQuestion.set(questionId, {
        correctAnswer,
        explanation: typeof key.explanation === "string" && key.explanation.trim()
          ? key.explanation.trim()
          : null,
      });
    }
  }

  const candidates: CustomQuestionCandidate[] = [];
  for (const row of rows) {
    const id = String(row.id ?? "").trim();
    const key = keyByQuestion.get(id);
    if (!key) continue;
    const prompt = String(row.question ?? "").trim();
    const options = customQuizOptions(row.options);
    if (!prompt || !options || !hasGradableOptionSet(options)) continue;
    if (!options.some((option) => option.label === key.correctAnswer)) continue;
    const imageUrls = rowImageUrls(row);
    const yearValue = Number(row.year);
    candidates.push({
      id,
      subject: String(row.subject ?? ""),
      year: Number.isInteger(yearValue) && yearValue > 0 ? yearValue : null,
      prompt,
      options,
      correctAnswer: key.correctAnswer,
      explanation: key.explanation,
      explanationImages: parseImageList(row.explanation_image_urls),
      imageUrl: customImageUrl(row, imageUrls),
      imageUrls,
      imagePosition: null,
      topic: typeof row.course === "string" && row.course.trim() ? row.course.trim() : null,
      sourceReference: null,
    });
  }
  return candidates;
}

async function buildCustomSharedSnapshot(
  supabase: SupabaseClient,
  owner: SharedQuizOwner,
  input: {
    examProgramId: "jupeb" | "jamb";
    subjects: string[];
    years: number[];
    questionCount: number;
    durationMinutes: number | null;
    title: string;
  },
): Promise<
  | { ok: true; snapshot: SharedQuizSnapshot }
  | { ok: false; status: number; error: string }
> {
  const candidates = input.examProgramId === "jamb"
    ? await loadJambCustomCandidates(supabase, input.subjects, input.years)
    : await loadJupebCustomCandidates(supabase, input.subjects, input.years);
  if (candidates.length < input.questionCount) {
    const source = input.examProgramId === "jamb" ? "reviewed JAMB" : "gradable JUPEB";
    return {
      ok: false,
      status: 409,
      error: `Only ${candidates.length} ${source} question${candidates.length === 1 ? "" : "s"} match this setup. Lower the question count or widen the subject/year filters.`,
    };
  }
  const selected = shuffleRows(candidates).slice(0, input.questionCount);
  const singleSubject = input.subjects.length === 1 ? input.subjects[0] : null;
  const label = singleSubject ? subjectLabelFor(singleSubject) : "Mixed subjects";
  const rawSnapshot = {
    version: 1,
    examProgramId: input.examProgramId,
    subject: singleSubject ?? "mixed",
    subjectLabel: label,
    title: input.title || `${label} CBT Practice`,
    durationMinutes: input.durationMinutes,
    createdAt: new Date().toISOString(),
    owner,
    questions: selected.map((question) => ({
      id: question.id,
      prompt: question.prompt,
      options: question.options,
      correctAnswer: question.correctAnswer,
      explanation: question.explanation,
      explanationImages: question.explanationImages,
      imageUrl: question.imageUrl,
      imageUrls: question.imageUrls,
      imagePosition: question.imagePosition,
      topic: question.topic,
      year: question.year,
      sourceReference: question.sourceReference,
    })),
  };
  try {
    return { ok: true, snapshot: buildCanonicalSharedQuiz(rawSnapshot, owner) };
  } catch (validationError) {
    return {
      ok: false,
      status: 400,
      error: validationError instanceof Error
        ? validationError.message
        : "This CBT setup could not be validated.",
    };
  }
}

async function expireAttemptsBatch(
  supabase: SupabaseClient,
  quiz: QuizRow,
  attempts: AttemptRow[],
  nowMs = Date.now(),
): Promise<AttemptRow[]> {
  const due = attempts.filter((attempt) => {
    if (attempt.status !== "in_progress" || !attempt.expires_at) return false;
    const expiresMs = new Date(attempt.expires_at).getTime();
    return Number.isFinite(expiresMs) && expiresMs <= nowMs;
  });
  if (due.length === 0) return attempts;

  const nowIso = new Date(nowMs).toISOString();
  const byId = new Map<string, AttemptRow>();
  const unresolvedIds: string[] = [];
  await Promise.all(
    due.map(async (attempt) => {
      const startsMs = new Date(attempt.started_at).getTime();
      const expiresMs = new Date(attempt.expires_at as string).getTime();
      const { result, submittedAt } = gradeExpiredSharedQuiz(
        quiz.snapshot,
        attempt.answers ?? {},
        startsMs,
        expiresMs,
        nowMs,
      );
      const { data, error } = await supabase
        .from("shared_quiz_attempts")
        .update({ status: "expired", submitted_at: submittedAt, result, updated_at: nowIso })
        .eq("id", attempt.id)
        .eq("status", "in_progress")
        .select("*")
        .maybeSingle();
      if (error) {
        console.warn("[shared-quizzes] Could not expire attempt:", error.message);
        unresolvedIds.push(attempt.id);
      } else if (data) {
        byId.set(attempt.id, data as AttemptRow);
      } else {
        unresolvedIds.push(attempt.id);
      }
    }),
  );

  if (unresolvedIds.length > 0) {
    const { data: latest, error } = await supabase
      .from("shared_quiz_attempts")
      .select("*")
      .in("id", unresolvedIds);
    if (error) {
      console.warn("[shared-quizzes] Could not re-read expired attempts:", error.message);
    } else {
      for (const row of (latest ?? []) as AttemptRow[]) byId.set(row.id, row);
    }
  }

  return attempts.map((attempt) => byId.get(attempt.id) ?? attempt);
}

async function resolveProfileNames(
  supabase: SupabaseClient,
  userIds: string[],
): Promise<Map<string, { display_name: string | null; avatar_url: string | null }>> {
  const unique = [...new Set(userIds.filter((id) => UUID_PATTERN.test(id)))];
  const map = new Map<string, { display_name: string | null; avatar_url: string | null }>();
  if (unique.length === 0) return map;
  const { data, error } = await supabase
    .from("profiles")
    .select("user_id, display_name, avatar_url")
    .in("user_id", unique);
  if (error) {
    console.warn("[shared-quizzes] Could not read attendee profiles:", error.message);
    return map;
  }
  for (const row of (data ?? []) as Array<{ user_id: string; display_name: string | null; avatar_url: string | null }>) {
    map.set(row.user_id, { display_name: row.display_name, avatar_url: row.avatar_url });
  }
  return map;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    return reply({ error: "Server configuration is incomplete." }, 500);
  }
  const supabase = safeServerClient(url, serviceKey);

  try {
    const body = (await request.json()) as JsonRecord;
    const action = String(body.action ?? "");
    const caller = await readCaller(supabase, request, url, serviceKey);

    if (action === "create") {
      if (!caller) return reply({ error: "Sign in to share this quiz practice." }, 401);
      const owner = await resolveOwner(supabase, caller);
      let snapshot: SharedQuizSnapshot;
      try {
        snapshot = buildCanonicalSharedQuiz(body.snapshot, owner);
      } catch (validationError) {
        return reply({
          error: validationError instanceof Error ? validationError.message : "Invalid quiz snapshot.",
        }, 400);
      }
      const { data, error } = await supabase
        .from("shared_quizzes")
        .insert({
          owner_id: caller.id,
          exam_program_id: snapshot.examProgramId,
          subject: snapshot.subject,
          subject_label: snapshot.subjectLabel,
          title: snapshot.title,
          duration_minutes: snapshot.durationMinutes,
          question_count: snapshot.questions.length,
          snapshot,
        })
        .select("*")
        .single();
      if (error || !data) {
        console.error("[shared-quizzes] create failed:", error?.message);
        return reply({ error: "Could not create this shared CBT practice. Please try again." }, 500);
      }
      const quiz = data as QuizRow;
      return reply({ quiz: publicQuizMeta(quiz) });
    }

    if (action === "create-custom") {
      if (!caller) return reply({ error: "Sign in to set up a shared CBT." }, 401);
      const examProgramId = String(body.exam_program_id ?? "");
      if (examProgramId !== "jupeb" && examProgramId !== "jamb") {
        return reply({ error: "Choose JUPEB or JAMB for this shared CBT." }, 400);
      }

      // Building a custom paper reads the whole published bank (question text,
      // options, answer keys and explanations) with the service role, so the
      // creator must hold an active trial/subscription for that programme —
      // the same entitlement the direct study_questions RLS policy enforces.
      const access = await hasActiveStudyAccess(
        url,
        serviceKey,
        readBearer(request),
        caller.id,
        examProgramId,
      );
      if (!access.allowed) {
        return reply({ error: access.reason ?? "Activate this programme to set up a shared CBT." }, 403);
      }

      const rawSubjects = Array.isArray(body.subjects) ? body.subjects : [];
      const subjects = [...new Set(
        rawSubjects
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
          .filter(Boolean),
      )];
      const validSubject = examProgramId === "jamb"
        ? (value: string) => isJambSubject(value)
        : (value: string) => (JUPEB_SUBJECT_CODES as readonly string[]).includes(value);
      if (subjects.some((subject) => !validSubject(subject))) {
        return reply({ error: "One of the selected subjects is not available for this programme." }, 400);
      }

      const rawYears = Array.isArray(body.years) ? body.years : [];
      const years = [...new Set(rawYears.map((value) => Number(value)))];
      if (years.some((year) => !Number.isInteger(year) || year < 2000 || year > 2100)) {
        return reply({ error: "Choose valid past-question years." }, 400);
      }

      const questionCount = Number(body.question_count);
      if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > 200) {
        return reply({ error: "Choose between 1 and 200 questions for this CBT." }, 400);
      }

      let durationMinutes: number | null = null;
      if (body.duration_minutes !== null && body.duration_minutes !== undefined && body.duration_minutes !== "") {
        const parsedDuration = Number(body.duration_minutes);
        if (!Number.isInteger(parsedDuration) || parsedDuration < 1 || parsedDuration > 240) {
          return reply({ error: "The quiz timer must be between 1 and 240 minutes." }, 400);
        }
        durationMinutes = parsedDuration;
      }

      const title = typeof body.title === "string" ? body.title.trim().slice(0, 160) : "";
      const owner = await resolveOwner(supabase, caller);
      const built = await buildCustomSharedSnapshot(supabase, owner, {
        examProgramId,
        subjects,
        years,
        questionCount,
        durationMinutes,
        title,
      });
      if (!built.ok) return reply({ error: built.error }, built.status);

      const snapshot = built.snapshot;
      const { data, error } = await supabase
        .from("shared_quizzes")
        .insert({
          owner_id: caller.id,
          exam_program_id: snapshot.examProgramId,
          subject: snapshot.subject,
          subject_label: snapshot.subjectLabel,
          title: snapshot.title,
          duration_minutes: snapshot.durationMinutes,
          question_count: snapshot.questions.length,
          snapshot,
        })
        .select("*")
        .single();
      if (error || !data) {
        console.error("[shared-quizzes] create-custom failed:", error?.message);
        return reply({ error: "Could not create this shared CBT practice. Please try again." }, 500);
      }
      return reply({ quiz: publicQuizMeta(data as QuizRow) });
    }

    if (action === "list-mine") {
      if (!caller) return reply({ error: "Sign in to see the CBT practices you shared." }, 401);
      const { data: quizData, error: quizError } = await supabase
        .from("shared_quizzes")
        .select("*")
        .eq("owner_id", caller.id)
        .order("created_at", { ascending: false })
        .limit(100);
      if (quizError) {
        console.error("[shared-quizzes] list-mine quizzes failed:", quizError.message);
        return reply({ error: "Could not load your shared CBTs. Please try again." }, 500);
      }
      const quizzes = (quizData ?? []) as QuizRow[];
      const quizMap = new Map(quizzes.map((quiz) => [quiz.id, quiz]));
      const groupedAttempts = new Map<string, AttemptRow[]>();
      if (quizzes.length > 0) {
        const { data: attemptData, error: attemptError } = await supabase
          .from("shared_quiz_attempts")
          .select("*")
          .in("quiz_id", quizzes.map((quiz) => quiz.id))
          .limit(5000);
        if (attemptError) {
          console.error("[shared-quizzes] list-mine attempts failed:", attemptError.message);
          return reply({ error: "Could not load your shared CBTs. Please try again." }, 500);
        }
        for (const row of (attemptData ?? []) as AttemptRow[]) {
          if (!quizMap.has(row.quiz_id)) continue;
          const list = groupedAttempts.get(row.quiz_id) ?? [];
          list.push(row);
          groupedAttempts.set(row.quiz_id, list);
        }
      }

      const effectiveByQuiz = new Map<string, AttemptRow[]>();
      await Promise.all(
        quizzes.map(async (quiz) => {
          const rows = groupedAttempts.get(quiz.id) ?? [];
          effectiveByQuiz.set(quiz.id, await expireAttemptsBatch(supabase, quiz, rows));
        }),
      );

      const items = quizzes.map((quiz) => {
        const attempts = effectiveByQuiz.get(quiz.id) ?? [];
        const submitted = attempts.filter((attempt) => attempt.status !== "in_progress");
        const inProgress = attempts.filter((attempt) => attempt.status === "in_progress");
        const scores = submitted
          .map((attempt) => attempt.result?.score)
          .filter((score): score is number => typeof score === "number");
        const activityCandidates = [
          quiz.created_at,
          quiz.updated_at ?? null,
          ...attempts.flatMap((attempt) => [attempt.submitted_at, attempt.updated_at, attempt.started_at]),
        ]
          .filter((value): value is string => typeof value === "string" && value.length > 0)
          .map((value) => Date.parse(value))
          .filter((value) => Number.isFinite(value));
        const lastActivityMs = activityCandidates.length ? Math.max(...activityCandidates) : Date.now();
        return {
          quiz: publicQuizMeta(quiz),
          summary: {
            total_attempts: attempts.length,
            submitted: submitted.length,
            in_progress: inProgress.length,
            average_score: scores.length
              ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length)
              : null,
            highest_score: scores.length ? Math.max(...scores) : null,
          },
          last_activity_at: new Date(lastActivityMs).toISOString(),
        };
      });
      items.sort((a, b) => Date.parse(b.last_activity_at) - Date.parse(a.last_activity_at));
      return reply({ quizzes: items, server_now: new Date().toISOString() });
    }

    if (action === "update") {
      if (!caller) return reply({ error: "Sign in to manage this shared CBT practice." }, 401);
      const quizId = typeof body.quiz_id === "string" ? body.quiz_id.trim() : "";
      if (!UUID_PATTERN.test(quizId)) return reply({ error: "A valid shared CBT practice is required." }, 400);
      const quiz = await findQuiz(supabase, { quiz_id: quizId });
      if (!quiz) return reply({ error: "This shared CBT practice was not found." }, 404);
      if (quiz.owner_id !== caller.id) {
        return reply({ error: "Only the person who shared this CBT practice can manage it." }, 403);
      }
      for (const field of ["closed", "archived", "rotate_token"] as const) {
        if (body[field] !== undefined && typeof body[field] !== "boolean") {
          return reply({ error: "Invalid shared CBT setting." }, 400);
        }
      }
      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = {};
      if (body.closed === true) patch.closed_at = quiz.closed_at ?? nowIso;
      if (body.closed === false) patch.closed_at = null;
      if (body.archived === true) patch.archived_at = quiz.archived_at ?? nowIso;
      if (body.archived === false) patch.archived_at = null;
      const rotated = body.rotate_token === true;
      if (rotated) patch.share_token = randomShareToken();
      if (Object.keys(patch).length === 0) {
        return reply({ error: "No shared CBT changes were provided." }, 400);
      }
      patch.updated_at = nowIso;
      const { data: updated, error: updateError } = await supabase
        .from("shared_quizzes")
        .update(patch)
        .eq("id", quiz.id)
        .eq("owner_id", caller.id)
        .select("*")
        .single();
      if (updateError || !updated) {
        console.error("[shared-quizzes] update failed:", updateError?.message);
        return reply({ error: "Could not update this shared CBT practice. Please try again." }, 500);
      }
      return reply({
        quiz: publicQuizMeta(updated as QuizRow),
        rotated_token: rotated,
        server_now: nowIso,
      });
    }

    if (action === "reset-attempt") {
      if (!caller) return reply({ error: "Sign in to manage this shared CBT practice." }, 401);
      const attemptId = typeof body.attempt_id === "string" ? body.attempt_id.trim() : "";
      if (!UUID_PATTERN.test(attemptId)) return reply({ error: "A valid attempt is required." }, 400);
      const { data: attemptData, error: attemptError } = await supabase
        .from("shared_quiz_attempts")
        .select("id, quiz_id")
        .eq("id", attemptId)
        .maybeSingle();
      if (attemptError) {
        console.error("[shared-quizzes] reset-attempt lookup failed:", attemptError.message);
        return reply({ error: "Could not reset that attempt. Please try again." }, 500);
      }
      if (!attemptData) {
        return reply({ error: "That attempt no longer exists. Refresh the scores." }, 404);
      }
      const quiz = await findQuiz(supabase, { quiz_id: String(attemptData.quiz_id) });
      if (!quiz) return reply({ error: "This shared CBT practice was not found." }, 404);
      if (quiz.owner_id !== caller.id) {
        return reply({ error: "Only the person who shared this CBT practice can reset attempts." }, 403);
      }
      const { error: deleteError } = await supabase
        .from("shared_quiz_attempts")
        .delete()
        .eq("id", attemptId)
        .eq("quiz_id", quiz.id);
      if (deleteError) {
        console.error("[shared-quizzes] reset-attempt delete failed:", deleteError.message);
        return reply({ error: "Could not reset that attempt. Please try again." }, 500);
      }
      return reply({
        reset: true,
        attempt_id: attemptId,
        quiz: publicQuizMeta(quiz),
        server_now: new Date().toISOString(),
      });
    }

    if (action === "load") {
      const quiz = await findQuiz(supabase, body);
      if (!quiz) return reply({ error: "This shared CBT practice was not found or is no longer available." }, 404);
      const isOwner = Boolean(caller && caller.id === quiz.owner_id);
      if (quiz.archived_at && !isOwner) {
        return reply({ error: "This shared CBT practice was not found or is no longer available." }, 404);
      }
      let viewerAttempt: ReturnType<typeof attemptSummary> = null;
      if (caller && caller.id !== quiz.owner_id) {
        const existing = await readAttemptForAttendee(supabase, quiz.id, caller.id);
        if (existing) {
          const effective = await expireIfNeeded(supabase, quiz, existing);
          viewerAttempt = attemptSummary(effective.attempt);
        }
      }
      return reply({
        quiz: publicQuizMeta(quiz),
        viewer_attempt: viewerAttempt,
        server_now: new Date().toISOString(),
      });
    }

    if (action === "start") {
      if (!caller) return reply({ error: "Sign in to start this CBT practice." }, 401);
      const quiz = await findQuiz(supabase, body);
      if (!quiz) return reply({ error: "This shared CBT practice was not found or is no longer available." }, 404);
      if (quiz.archived_at) {
        return reply({ error: "This shared CBT practice was not found or is no longer available." }, 404);
      }
      if (caller.id === quiz.owner_id) {
        return reply({ error: "This is your shared CBT practice. View the scores instead of attempting it." }, 409);
      }

      let attempt = await readAttemptForAttendee(supabase, quiz.id, caller.id);
      if (!attempt) {
        if (quiz.closed_at) {
          return reply({ error: "Submissions for this CBT practice are closed." }, 409);
        }
        // Starting a paper serves its questions; require an active programme
        // entitlement (same rule as studying the bank directly). Existing
        // in-progress attempts can always be resumed and submitted.
        const quizProgram = quiz.exam_program_id === "jamb" ? "jamb" : "jupeb";
        const access = await hasActiveStudyAccess(
          url,
          serviceKey,
          readBearer(request),
          caller.id,
          quizProgram,
        );
        if (!access.allowed) {
          return reply({ error: access.reason ?? "Activate this programme to attempt this CBT." }, 403);
        }
        const now = new Date();
        const expiresAt = quiz.duration_minutes
          ? new Date(now.getTime() + quiz.duration_minutes * 60_000).toISOString()
          : null;
        const { data, error } = await supabase
          .from("shared_quiz_attempts")
          .insert({
            quiz_id: quiz.id,
            attendee_id: caller.id,
            status: "in_progress",
            started_at: now.toISOString(),
            expires_at: expiresAt,
            answers: {},
          })
          .select("*")
          .single();
        if (error?.code === "23505") {
          attempt = await readAttemptForAttendee(supabase, quiz.id, caller.id);
        } else if (error || !data) {
          console.error("[shared-quizzes] start insert failed:", error?.message);
          return reply({ error: "Could not start this CBT practice. Please try again." }, 500);
        } else {
          attempt = data as AttemptRow;
        }
      }
      if (!attempt) return reply({ error: "Could not start this CBT practice. Please try again." }, 500);

      const effective = await expireIfNeeded(supabase, quiz, attempt);
      return reply({
        quiz: publicQuizMeta(quiz),
        attempt: {
          id: effective.attempt.id,
          status: effective.attempt.status,
          started_at: effective.attempt.started_at,
          expires_at: effective.attempt.expires_at,
          submitted_at: effective.attempt.submitted_at,
        },
        answers: effective.attempt.answers ?? {},
        questions: effective.attempt.status === "in_progress" ? sanitizePublicQuestions(quiz.snapshot) : undefined,
        result: effective.result,
        review: effective.attempt.status === "in_progress"
          ? undefined
          : effective.review ?? gradeSharedQuiz(
              quiz.snapshot,
              effective.attempt.answers ?? {},
              effective.result?.time_spent_seconds ?? 0,
            ).review,
        server_now: new Date().toISOString(),
      });
    }

    if (action === "save-answer") {
      if (!caller) return reply({ error: "Sign in to save your answers." }, 401);
      const attemptId = typeof body.attempt_id === "string" ? body.attempt_id.trim() : "";
      if (!UUID_PATTERN.test(attemptId)) return reply({ error: "A valid attempt is required." }, 400);
      const { data: attemptData, error: attemptError } = await supabase
        .from("shared_quiz_attempts")
        .select("*")
        .eq("id", attemptId)
        .eq("attendee_id", caller.id)
        .maybeSingle();
      if (attemptError) throw new Error(attemptError.message);
      if (!attemptData) return reply({ error: "Attempt not found." }, 404);
      let attempt = attemptData as AttemptRow;
      const { data: quizData, error: quizError } = await supabase
        .from("shared_quizzes")
        .select("*")
        .eq("id", attempt.quiz_id)
        .single();
      if (quizError || !quizData) return reply({ error: "This shared CBT practice is no longer available." }, 404);
      const quiz = quizData as QuizRow;
      if (quiz.archived_at) {
        return reply({ error: "This shared CBT practice is no longer available." }, 404);
      }

      const effective = await expireIfNeeded(supabase, quiz, attempt);
      attempt = effective.attempt;
      if (attempt.status !== "in_progress") {
        return reply({
          saved: false,
          expired: true,
          attempt: {
            id: attempt.id,
            status: attempt.status,
            started_at: attempt.started_at,
            expires_at: attempt.expires_at,
            submitted_at: attempt.submitted_at,
          },
          result: effective.result,
          review: effective.review ?? gradeSharedQuiz(
            quiz.snapshot,
            attempt.answers ?? {},
            effective.result?.time_spent_seconds ?? 0,
          ).review,
          server_now: new Date().toISOString(),
        });
      }

      const sequence = Number(body.sequence);
      if (!Number.isInteger(sequence) || sequence < 1) {
        return reply({ error: "A valid question sequence is required." }, 400);
      }
      const question = quiz.snapshot.questions.find((item) => item.sequence === sequence);
      if (!question) return reply({ error: "Question not found in this quiz." }, 404);
      let selectedOption: string | null;
      try {
        selectedOption = answerOptionsForQuestion(question, body.selected_option);
      } catch (selectionError) {
        return reply({
          error: selectionError instanceof Error ? selectionError.message : "Invalid selection.",
        }, 400);
      }

      const answers = { ...(attempt.answers ?? {}) };
      if (selectedOption) answers[String(sequence)] = selectedOption;
      else delete answers[String(sequence)];

      const { data: updated, error: saveError } = await supabase
        .from("shared_quiz_attempts")
        .update({ answers, updated_at: new Date().toISOString() })
        .eq("id", attempt.id)
        .eq("status", "in_progress")
        .select("*")
        .maybeSingle();
      if (saveError) {
        console.error("[shared-quizzes] save-answer failed:", saveError.message);
        return reply({ error: "Could not save your answer. Please try again." }, 500);
      }
      if (!updated) {
        const latest = await readAttemptForAttendee(supabase, quiz.id, caller.id);
        if (latest) {
          const expired = await expireIfNeeded(supabase, quiz, latest);
          return reply({
            saved: false,
            expired: expired.attempt.status !== "in_progress",
            attempt: {
              id: expired.attempt.id,
              status: expired.attempt.status,
              started_at: expired.attempt.started_at,
              expires_at: expired.attempt.expires_at,
              submitted_at: expired.attempt.submitted_at,
            },
            result: expired.result,
            review: expired.review,
            server_now: new Date().toISOString(),
          });
        }
        return reply({ error: "This attempt is no longer accepting answers." }, 409);
      }
      return reply({ saved: true, sequence, saved_at: new Date().toISOString() });
    }

    if (action === "submit") {
      if (!caller) return reply({ error: "Sign in to submit your CBT practice." }, 401);
      const attemptId = typeof body.attempt_id === "string" ? body.attempt_id.trim() : "";
      if (!UUID_PATTERN.test(attemptId)) return reply({ error: "A valid attempt is required." }, 400);
      const { data: attemptData, error: attemptError } = await supabase
        .from("shared_quiz_attempts")
        .select("*")
        .eq("id", attemptId)
        .eq("attendee_id", caller.id)
        .maybeSingle();
      if (attemptError) throw new Error(attemptError.message);
      if (!attemptData) return reply({ error: "Attempt not found." }, 404);
      let attempt = attemptData as AttemptRow;
      const { data: quizData, error: quizError } = await supabase
        .from("shared_quizzes")
        .select("*")
        .eq("id", attempt.quiz_id)
        .single();
      if (quizError || !quizData) return reply({ error: "This shared CBT practice is no longer available." }, 404);
      const quiz = quizData as QuizRow;
      if (quiz.archived_at) {
        return reply({ error: "This shared CBT practice is no longer available." }, 404);
      }

      const expiredAlready = Boolean(
        attempt.expires_at && new Date(attempt.expires_at).getTime() <= Date.now(),
      );
      if (attempt.status === "in_progress" && !expiredAlready) {
        // Accept the final answer map in the submit request so a fast last tap
        // is never lost to a race with the autosave queue. Merge over the
        // stored answers so a stale client (second tab, empty retry payload)
        // can never wipe answers that were already saved. Expired attempts
        // ignore late answers and grade only what was saved in time.
        if (body.answers !== undefined) {
          const finalAnswers = {
            ...((attempt.answers ?? {}) as Record<string, string>),
            ...sanitizeAnswerMap(quiz.snapshot, body.answers),
          };
          const nowIso = new Date().toISOString();
          const { data: merged, error: mergeError } = await supabase
            .from("shared_quiz_attempts")
            .update({ answers: finalAnswers, updated_at: nowIso })
            .eq("id", attempt.id)
            .eq("status", "in_progress")
            .select("*")
            .maybeSingle();
          if (mergeError) throw new Error(mergeError.message);
          if (merged) attempt = merged as AttemptRow;
        }
      }

      const effective = await expireIfNeeded(supabase, quiz, attempt);
      attempt = effective.attempt;
      if (attempt.status !== "in_progress") {
        return reply({
          attempt: {
            id: attempt.id,
            status: attempt.status,
            started_at: attempt.started_at,
            expires_at: attempt.expires_at,
            submitted_at: attempt.submitted_at,
          },
          result: effective.result,
          review: effective.review ?? gradeSharedQuiz(
            quiz.snapshot,
            attempt.answers ?? {},
            effective.result?.time_spent_seconds ?? 0,
          ).review,
          idempotent_replay: true,
          server_now: new Date().toISOString(),
        });
      }
      const finalStatus = expiredAlready ? "expired" : "submitted";
      const finished = await finalizeAttempt(supabase, quiz, attempt, finalStatus);
      return reply({
        attempt: {
          id: finished.attempt.id,
          status: finished.attempt.status,
          started_at: finished.attempt.started_at,
          expires_at: finished.attempt.expires_at,
          submitted_at: finished.attempt.submitted_at,
        },
        result: finished.result,
        review: finished.review,
        idempotent_replay: false,
        server_now: new Date().toISOString(),
      });
    }

    if (action === "attempt-review") {
      if (!caller) return reply({ error: "Sign in to view this attempt." }, 401);
      const quiz = await findQuiz(supabase, body);
      if (!quiz) return reply({ error: "This shared CBT practice was not found or is no longer available." }, 404);
      if (quiz.owner_id !== caller.id) {
        return reply({ error: "Only the person who shared this CBT practice can see attempt answers." }, 403);
      }
      const attemptId = typeof body.attempt_id === "string" ? body.attempt_id.trim() : "";
      if (!UUID_PATTERN.test(attemptId)) return reply({ error: "A valid attempt is required." }, 400);
      const { data: attemptData, error: attemptError } = await supabase
        .from("shared_quiz_attempts")
        .select("*")
        .eq("id", attemptId)
        .eq("quiz_id", quiz.id)
        .maybeSingle();
      if (attemptError) throw new Error(attemptError.message);
      if (!attemptData) return reply({ error: "That attempt was not found." }, 404);

      // An attempt whose timer ran out while the owner was away still needs
      // grading before its answers can be read back.
      const effective = await expireIfNeeded(supabase, quiz, attemptData as AttemptRow);
      const attempt = effective.attempt;
      const profile = (await resolveProfileNames(supabase, [attempt.attendee_id])).get(attempt.attendee_id);
      const result = effective.result ?? attempt.result ?? null;
      const review = effective.review ?? gradeSharedQuiz(
        quiz.snapshot,
        attempt.answers ?? {},
        result?.time_spent_seconds ?? 0,
      ).review;

      return reply({
        attempt: {
          id: attempt.id,
          attendee_id: attempt.attendee_id,
          display_name: profile?.display_name?.trim() || "Rutex learner",
          avatar_url: profile?.avatar_url ?? null,
          status: attempt.status,
          started_at: attempt.started_at,
          expires_at: attempt.expires_at,
          submitted_at: attempt.submitted_at,
          answered_count: Object.keys(attempt.answers ?? {}).length,
          total_questions: quiz.question_count,
          result,
          score: result && typeof result.score === "number" ? result.score : null,
        },
        review,
        server_now: new Date().toISOString(),
      });
    }

    if (action === "results") {
      if (!caller) return reply({ error: "Sign in to view this quiz's scores." }, 401);
      const quiz = await findQuiz(supabase, body);
      if (!quiz) return reply({ error: "This shared CBT practice was not found or is no longer available." }, 404);
      if (quiz.owner_id !== caller.id) {
        return reply({ error: "Only the person who shared this CBT practice can see the scores." }, 403);
      }
      const { data: attemptRows, error: attemptsError } = await supabase
        .from("shared_quiz_attempts")
        .select("*")
        .eq("quiz_id", quiz.id)
        .order("created_at", { ascending: false });
      if (attemptsError) throw new Error(attemptsError.message);

      const effectiveAttempts = await expireAttemptsBatch(
        supabase,
        quiz,
        (attemptRows ?? []) as AttemptRow[],
      );

      const profileMap = await resolveProfileNames(
        supabase,
        effectiveAttempts.map((attempt) => attempt.attendee_id),
      );
      const ranked = effectiveAttempts
        .map((attempt) => {
          const profile = profileMap.get(attempt.attendee_id);
          const result = attempt.result ?? null;
          const score = result && typeof result.score === "number" ? result.score : null;
          return {
            id: attempt.id,
            attendee_id: attempt.attendee_id,
            display_name: profile?.display_name?.trim() || "Rutex learner",
            avatar_url: profile?.avatar_url ?? null,
            status: attempt.status,
            started_at: attempt.started_at,
            expires_at: attempt.expires_at,
            submitted_at: attempt.submitted_at,
            answered_count: Object.keys(attempt.answers ?? {}).length,
            total_questions: quiz.question_count,
            result,
            score,
          };
        })
        .sort((a, b) => {
          const aTime = new Date(a.submitted_at ?? a.started_at).getTime();
          const bTime = new Date(b.submitted_at ?? b.started_at).getTime();
          return bTime - aTime;
        });

      const submitted = ranked.filter((row) => row.status !== "in_progress");
      const inProgress = ranked.filter((row) => row.status === "in_progress");
      const scores = submitted
        .map((row) => row.score)
        .filter((score): score is number => typeof score === "number");
      return reply({
        quiz: publicQuizMeta(quiz),
        summary: {
          total_attempts: ranked.length,
          submitted: submitted.length,
          in_progress: inProgress.length,
          average_score: scores.length
            ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length)
            : null,
          highest_score: scores.length ? Math.max(...scores) : null,
        },
        attempts: ranked,
        question_stats: buildQuestionStats(
          quiz.snapshot,
          effectiveAttempts.map((attempt) => ({
            status: attempt.status,
            answers: attempt.answers,
          })),
        ),
        server_now: new Date().toISOString(),
      });
    }

    return reply({ error: "Unsupported shared-quiz action." }, 400);
  } catch (error) {
    console.error("[shared-quizzes]", error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500));
    return reply({ error: "Something went wrong with this shared CBT practice. Please try again." }, 500);
  }
});
