import { supabase } from "@/integrations/supabase/client";
import type { MCQOption } from "@/types/question";
import { JAMB_QUESTION_BANK_SUBJECTS, type JambSubject } from "@/lib/jamb-config";
import { JAMB_STUDENT_QUESTION_VISIBILITY } from "@/lib/jamb-question-visibility";

export interface JambQuestion {
  id: string;
  subject: JambSubject;
  year: number;
  category: "objective";
  question: string;
  options: MCQOption[];
  topic?: string;
  sortOrder: number;
  imageUrl?: string;
  imageUrls: string[];
  imagePosition?: string;
  sourceReference?: string;
  sourcePage?: number;
  sourceQuestionNumber?: string;
  /** Admin-only fields are returned only by the protected question manager endpoint. */
  correctAnswer?: string;
  explanation?: string;
  answerKeyStatus?: string;
  answerKeyVerified?: boolean;
  answerConfidence?: "unrated" | "low" | "medium" | "high";
  confidenceNote?: string;
  evidenceReference?: string;
  draftVersion?: number;
  /** Present only in the protected admin question-manager response. */
  reviewStatus?: string;
  hidden?: boolean;
  difficulty?: "easy" | "medium" | "hard" | string;
  sourceDocument?: string;
  rightsNote?: string;
}

export interface JambSubjectSummary {
  subject: JambSubject;
  count: number;
  years: number[];
}

type QuestionRow = {
  id: string;
  subject: JambSubject;
  year: number;
  category: string;
  question: string | null;
  options: unknown;
  course: string | null;
  sort_order: number | null;
  image_url: string | null;
  image_urls: unknown;
  image_position: string | null;
  source_ref: string | null;
  source_document: string | null;
  source_page: number | null;
  source_question_number: string | null;
};

const QUESTION_COLUMNS = [
  "id", "subject", "year", "category", "question", "options", "course",
  "sort_order", "image_url", "image_urls", "image_position", "source_ref",
  "source_document", "source_page", "source_question_number",
].join(",");

function mapOptions(value: unknown): MCQOption[] {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); } catch { return []; }
  }
  if (Array.isArray(parsed)) {
    return parsed.flatMap((entry): MCQOption[] => {
      if (typeof entry === "string") return [];
      if (!entry || typeof entry !== "object") return [];
      const record = entry as Record<string, unknown>;
      const label = String(record.label ?? "").trim().toUpperCase();
      const text = String(record.text ?? "").trim();
      return /^[A-E]$/.test(label) && text ? [{ label, text }] : [];
    });
  }
  if (parsed && typeof parsed === "object") {
    return Object.entries(parsed as Record<string, unknown>).flatMap(([label, value]): MCQOption[] => {
      const text = String(value ?? "").trim();
      return /^[A-E]$/i.test(label) && text
        ? [{ label: label.toUpperCase(), text }]
        : [];
    });
  }
  return [];
}

interface SearchCacheEntry {
  userId: string;
  loadedAt: number;
  questions: JambQuestion[];
  count: number;
}

const jambQuestionSearchCache = new Map<string, SearchCacheEntry>();
const JAMB_QUESTION_SEARCH_CACHE_TTL_MS = 60_000;
const JAMB_QUESTION_SEARCH_CACHE_MAX_ENTRIES = 48;

let subjectSummaryCache: { userId: string; loadedAt: number; rows: JambSubjectSummary[] } | null = null;
const SUBJECT_SUMMARY_TTL_MS = 60_000;
let currentJambUserId: string | null | undefined;
let jambAuthListenerInstalled = false;

function setCurrentJambUser(userId: string | null): void {
  if (currentJambUserId === userId) return;
  currentJambUserId = userId;
  jambQuestionSearchCache.clear();
  subjectSummaryCache = null;
}

function installJambAuthListener(): void {
  if (jambAuthListenerInstalled) return;
  jambAuthListenerInstalled = true;

  // Match JUPEB's account-aware data layer: never let one account reuse a
  // previous account's in-memory bank or counts after sign-out/account switch.
  supabase.auth.onAuthStateChange((_event, session) => {
    setCurrentJambUser(session?.user.id ?? null);
  });
}

async function requireJambSession(): Promise<string> {
  installJambAuthListener();

  // getSession() waits for Supabase's persisted session restoration. JAMB's
  // summary RPCs are SECURITY INVOKER and obey RLS, so calling them before
  // this resolves can silently return an empty bank to the first page load.
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;

  const userId = data.session?.user.id;
  if (!userId) {
    setCurrentJambUser(null);
    throw new Error("Your sign-in session is unavailable. Sign in again, then retry JAMB past questions.");
  }

  setCurrentJambUser(userId);
  return userId;
}

function assertJambUserUnchanged(userId: string): void {
  if (currentJambUserId !== userId) {
    throw new Error("Your account changed while JAMB questions were loading. Please retry.");
  }
}

function getSourceQuestionSequence(value?: string): { number: number; suffix: string } | null {
  const sourceNumber = String(value ?? "").trim();
  const match = /(\d+)/.exec(sourceNumber);
  if (!match) return null;
  const suffix = sourceNumber.slice((match.index ?? 0) + match[0].length)
    .match(/^[a-z]+/i)?.[0]?.toLowerCase() ?? "";
  return { number: Number(match[0]), suffix };
}

/**
 * Preserve explicit admin ordering where present. Legacy/imported JAMB rows
 * often have sort_order=0, so use their printed source number as the fallback.
 * This prevents IDs from deciding question order and keeps Q29/Q29b together.
 */
export function compareJambQuestionOrder(a: JambQuestion, b: JambQuestion): number {
  if (a.year !== b.year) return a.year - b.year;

  const aSequence = getSourceQuestionSequence(a.sourceQuestionNumber);
  const bSequence = getSourceQuestionSequence(b.sourceQuestionNumber);
  const aOrder = a.sortOrder > 0 ? a.sortOrder : aSequence?.number ?? Number.MAX_SAFE_INTEGER;
  const bOrder = b.sortOrder > 0 ? b.sortOrder : bSequence?.number ?? Number.MAX_SAFE_INTEGER;
  if (aOrder !== bOrder) return aOrder - bOrder;
  const aHasExplicitOrder = a.sortOrder > 0;
  const bHasExplicitOrder = b.sortOrder > 0;
  if (aHasExplicitOrder !== bHasExplicitOrder) return aHasExplicitOrder ? -1 : 1;

  if (aSequence && bSequence && aSequence.number === bSequence.number) {
    const suffixOrder = aSequence.suffix.localeCompare(bSequence.suffix);
    if (suffixOrder !== 0) return suffixOrder;
  }

  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.id.localeCompare(b.id);
}

/** Clear cached learner question lists after the admin manager changes a bank. */
export function invalidateJambQuestionSearchCache(): void {
  jambQuestionSearchCache.clear();
  subjectSummaryCache = null;
}

function mapQuestion(row: QuestionRow): JambQuestion {
  let imageUrls: string[] = [];
  if (Array.isArray(row.image_urls)) {
    imageUrls = row.image_urls.filter((url): url is string => typeof url === "string" && url.length > 0);
  } else if (typeof row.image_urls === "string") {
    try {
      const parsed = JSON.parse(row.image_urls);
      if (Array.isArray(parsed)) imageUrls = parsed.filter((url): url is string => typeof url === "string" && url.length > 0);
    } catch { /* keep the legacy single-image field */ }
  }
  if (imageUrls.length === 0 && row.image_url) imageUrls = [row.image_url];

  return {
    id: row.id,
    subject: row.subject as JambSubject,
    year: row.year,
    category: "objective",
    question: row.question ?? "",
    options: mapOptions(row.options),
    topic: row.course ?? undefined,
    sortOrder: row.sort_order ?? 0,
    imageUrl: row.image_url ?? imageUrls[0],
    imageUrls,
    imagePosition: row.image_position ?? undefined,
    sourceReference: row.source_ref ?? row.source_document ?? undefined,
    sourcePage: row.source_page ?? undefined,
    sourceQuestionNumber: row.source_question_number ?? undefined,
  };
}

function isMissingJambSchema(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "42P01" ||
    /column .* does not exist|relation .* does not exist|schema cache/i.test(error.message ?? "");
}

export class JambSchemaUnavailableError extends Error {
  constructor(message = "The JAMB database migration has not been applied yet.") {
    super(message);
    this.name = "JambSchemaUnavailableError";
  }
}

function isMissingJambSummaryFunction(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "PGRST202" ||
    /could not find the function .*get_jamb_(?:subject|question_year)_summaries/i.test(error.message ?? "");
}

/**
 * Fallback for environments where the summary RPC has not been applied yet.
 * PostgREST caps a single response at 1,000 rows, so this must page.
 */
async function getJambSubjectSummariesByPaging(
  subjects: readonly JambSubject[],
): Promise<JambSubjectSummary[]> {
  const pageSize = 1000;
  const totals = new Map<JambSubject, { count: number; years: Set<number> }>();
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from("study_questions")
      .select("subject,year")
      .eq("exam_program_id", "jamb")
      .eq("review_status", JAMB_STUDENT_QUESTION_VISIBILITY.review_status)
      .eq("hidden", JAMB_STUDENT_QUESTION_VISIBILITY.hidden)
      .eq("category", "objective")
      .order("subject", { ascending: true })
      .order("year", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
    if (error) throw error;

    const page = data ?? [];
    for (const row of page) {
      const subject = row.subject as JambSubject;
      if (!subjects.includes(subject)) continue;
      const entry = totals.get(subject) ?? { count: 0, years: new Set<number>() };
      entry.count += 1;
      entry.years.add(row.year);
      totals.set(subject, entry);
    }

    if (page.length < pageSize) break;
    offset += pageSize;
  }

  return subjects.map((subject) => {
    const entry = totals.get(subject);
    return {
      subject,
      count: entry?.count ?? 0,
      years: [...(entry?.years ?? [])].sort((a, b) => a - b),
    };
  });
}

export async function getJambSubjectSummaries(): Promise<JambSubjectSummary[]> {
  const userId = await requireJambSession();
  if (
    subjectSummaryCache?.userId === userId &&
    Date.now() - subjectSummaryCache.loadedAt < SUBJECT_SUMMARY_TTL_MS
  ) {
    return subjectSummaryCache.rows;
  }

  const subjects: readonly JambSubject[] = JAMB_QUESTION_BANK_SUBJECTS;
  const { data, error } = await supabase.rpc("get_jamb_subject_summaries");

  if (!error) {
    const rows = (data ?? []) as Array<{
      subject: string;
      question_count: number | string;
      years: number[] | null;
    }>;
    const bySubject = new Map(rows.map((row) => [row.subject, row]));
    const results = subjects.map((subject) => {
      const row = bySubject.get(subject);
      return {
        subject,
        count: Number(row?.question_count ?? 0),
        years: [...new Set((row?.years ?? []).map(Number))]
          .filter(Number.isFinite)
          .sort((a, b) => a - b),
      };
    });

    assertJambUserUnchanged(userId);
    if (results.some((row) => row.count > 0)) {
      subjectSummaryCache = { userId, loadedAt: Date.now(), rows: results };
      return results;
    }

    // A zero-row RPC response is ambiguous under RLS: it can mean that the
    // auth session or programme entitlement was not ready for that request.
    // Mirror JUPEB's safe paged fallback, and do not cache an empty response.
    const fallback = await getJambSubjectSummariesByPaging(subjects);
    assertJambUserUnchanged(userId);
    if (fallback.some((row) => row.count > 0)) {
      subjectSummaryCache = { userId, loadedAt: Date.now(), rows: fallback };
    }
    return fallback;
  }

  if (!isMissingJambSummaryFunction(error)) {
    if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
    throw error;
  }

  const results = await getJambSubjectSummariesByPaging(subjects);
  assertJambUserUnchanged(userId);
  if (results.some((row) => row.count > 0)) {
    subjectSummaryCache = { userId, loadedAt: Date.now(), rows: results };
  }
  return results;
}


/** Mirrors the JAMB CBT server's exact A-D candidate eligibility rule. */
export function isJambCbtQuestionCandidate(candidate: { question: unknown; options: unknown }): boolean {
  const question = String(candidate.question ?? "").trim();
  let parsed = candidate.options;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); } catch { return false; }
  }
  if (!Array.isArray(parsed)) return false;

  const options = parsed.flatMap((value): Array<{ label: string; text: string }> => {
    if (!value || typeof value !== "object") return [];
    const option = value as Record<string, unknown>;
    const label = String(option.label ?? "").toUpperCase();
    const text = String(option.text ?? "");
    return /^[A-E]$/.test(label) && text.trim() ? [{ label, text }] : [];
  });
  return question.length >= 8 &&
    ((options.length === 4 && options.map((option) => option.label).join(",") === "A,B,C,D") ||
      (options.length === 5 && options.map((option) => option.label).join(",") === "A,B,C,D,E"));
}

/** Count the same first 500 published candidates the server can draw from. */
export async function getJambCbtAvailableQuestionCount(
  subject: JambSubject,
): Promise<number> {
  const userId = await requireJambSession();
  const { data, error } = await supabase
    .from("study_questions")
    .select("question,options")
    .eq("exam_program_id", "jamb")
    .eq("review_status", JAMB_STUDENT_QUESTION_VISIBILITY.review_status)
    .eq("hidden", JAMB_STUDENT_QUESTION_VISIBILITY.hidden)
    .eq("subject", subject)
    .eq("category", "objective")
    .limit(500);

  if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
  if (error) throw error;
  assertJambUserUnchanged(userId);
  return (data ?? []).filter(isJambCbtQuestionCandidate).length;
}

export interface JambQuestionMetadata {
  id: string;
  subject: JambSubject;
  year: number;
}

/** Read only public metadata needed to group a learner's JAMB activity. */
export async function getJambQuestionMetadataByIds(questionIds: string[]): Promise<JambQuestionMetadata[]> {
  const uniqueIds = [...new Set(questionIds.filter((id) => typeof id === "string" && id.length > 0))];
  if (uniqueIds.length === 0) return [];
  const userId = await requireJambSession();

  const chunks: string[][] = [];
  for (let index = 0; index < uniqueIds.length; index += 100) {
    chunks.push(uniqueIds.slice(index, index + 100));
  }

  const rows = await Promise.all(chunks.map(async (ids) => {
    const { data, error } = await supabase
      .from("study_questions")
      .select("id,subject,year")
      .eq("exam_program_id", "jamb")
      .eq("review_status", JAMB_STUDENT_QUESTION_VISIBILITY.review_status)
      .eq("hidden", JAMB_STUDENT_QUESTION_VISIBILITY.hidden)
      .in("id", ids);

    if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
    if (error) throw error;
    return (data ?? []).map((row) => ({
      id: row.id,
      subject: row.subject as JambSubject,
      year: row.year,
    }));
  }));

  assertJambUserUnchanged(userId);
  return rows.flat();
}

/**
 * Load the public metadata for the complete published JAMB bank.
 * Answer keys and explanations are deliberately not selected here.
 * Pagination keeps subject totals and spaced-repetition statistics accurate
 * without loading question text or protected answers into the learner client.
 */
export async function getJambPublishedQuestionMetadata(): Promise<JambQuestionMetadata[]> {
  const userId = await requireJambSession();
  const subjects: readonly JambSubject[] = JAMB_QUESTION_BANK_SUBJECTS;
  const pageSize = 1000;
  const perSubject = await Promise.all(subjects.map(async (subject) => {
    const rows: JambQuestionMetadata[] = [];
    let offset = 0;

    while (true) {
      const { data, error } = await supabase
        .from("study_questions")
        .select("id,subject,year")
        .eq("exam_program_id", "jamb")
        .eq("review_status", JAMB_STUDENT_QUESTION_VISIBILITY.review_status)
        .eq("hidden", JAMB_STUDENT_QUESTION_VISIBILITY.hidden)
        .eq("subject", subject)
        .eq("category", "objective")
        .order("year", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);

      if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
      if (error) throw error;

      const page = (data ?? []).map((row) => ({
        id: row.id,
        subject: row.subject as JambSubject,
        year: row.year,
      }));
      rows.push(...page);

      if (page.length < pageSize) break;
      offset += pageSize;
    }
    return rows;
  }));

  assertJambUserUnchanged(userId);
  return perSubject.flat();
}

export interface JambQuestionYearSummaries {
  years: number[];
  counts: Record<number, number>;
}

async function getJambQuestionYearSummariesByPaging(
  subject: JambSubject,
): Promise<JambQuestionYearSummaries> {
  const pageSize = 1000;
  const counts: Record<number, number> = {};
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from("study_questions")
      .select("year")
      .eq("exam_program_id", "jamb")
      .eq("review_status", JAMB_STUDENT_QUESTION_VISIBILITY.review_status)
      .eq("hidden", JAMB_STUDENT_QUESTION_VISIBILITY.hidden)
      .eq("subject", subject)
      .eq("category", "objective")
      .order("year", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
    if (error) throw error;

    const page = data ?? [];
    for (const row of page) counts[row.year] = (counts[row.year] ?? 0) + 1;

    if (page.length < pageSize) break;
    offset += pageSize;
  }

  return { years: Object.keys(counts).map(Number).sort((a, b) => a - b), counts };
}

export async function getJambQuestionYearSummaries(
  subject: JambSubject,
): Promise<JambQuestionYearSummaries> {
  const userId = await requireJambSession();
  const { data, error } = await supabase.rpc("get_jamb_question_year_summaries", {
    p_subject: subject,
  });

  if (!error) {
    const counts: Record<number, number> = {};
    for (const row of (data ?? []) as Array<{ year: number | string; question_count: number | string }>) {
      const year = Number(row.year);
      const count = Number(row.question_count);
      if (Number.isFinite(year) && Number.isFinite(count)) counts[year] = count;
    }

    assertJambUserUnchanged(userId);
    if (Object.keys(counts).length > 0) {
      return { years: Object.keys(counts).map(Number).sort((a, b) => a - b), counts };
    }

    // The RPC can successfully return [] while RLS filters rows. Re-read via
    // the same paged table path used by the JUPEB data layer before reporting
    // a genuinely empty subject.
    const fallback = await getJambQuestionYearSummariesByPaging(subject);
    assertJambUserUnchanged(userId);
    return fallback;
  }

  if (!isMissingJambSummaryFunction(error)) {
    if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
    throw error;
  }

  const fallback = await getJambQuestionYearSummariesByPaging(subject);
  assertJambUserUnchanged(userId);
  return fallback;
}

export async function getJambQuestionYears(subject: JambSubject): Promise<number[]> {
  return (await getJambQuestionYearSummaries(subject)).years;
}

export async function searchJambQuestions(args: {
  subject: JambSubject;
  year?: number | null;
  search?: string;
  offset?: number;
  limit?: number;
}): Promise<{ questions: JambQuestion[]; count: number }> {
  const userId = await requireJambSession();
  const { subject, year, search, offset = 0, limit = 20 } = args;
  const normalizedSearch = search?.trim() ?? "";
  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  // Cache an individual server page, not the entire subject bank. This keeps
  // navigation light on slower mobile connections and lets PostgreSQL sort
  // and paginate before the question payload reaches the device.
  const cacheKey = [
    userId,
    subject,
    year ?? "all",
    normalizedSearch.toLocaleLowerCase(),
    safeOffset,
    safeLimit,
  ].join("|");
  const cached = jambQuestionSearchCache.get(cacheKey);
  const now = Date.now();
  const entry = cached && now - cached.loadedAt < JAMB_QUESTION_SEARCH_CACHE_TTL_MS
    ? cached
    : undefined;

  if (entry) {
    return { questions: entry.questions, count: entry.count };
  }

  const rpcRequest = supabase.rpc("search_jamb_past_questions", {
    p_subject: subject,
    p_year: year ?? null,
    p_search: normalizedSearch || null,
    p_offset: safeOffset,
    p_limit: safeLimit,
  });
  // Some older embedded WebViews and test runtimes do not expose the static
  // AbortSignal.timeout helper. Keep the RPC usable there; modern runtimes
  // still get a bounded request.
  const request = typeof AbortSignal.timeout === "function"
    ? rpcRequest.abortSignal(AbortSignal.timeout(15_000))
    : rpcRequest;
  const { data, error } = await request;

  if (error) {
    if (
      error.code === "PGRST202" ||
      /could not find the function .*search_jamb_past_questions/i.test(error.message ?? "")
    ) {
      throw new JambSchemaUnavailableError("The JAMB question search migration has not been applied yet.");
    }
    if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
    throw error;
  }

  const payload = data && typeof data === "object"
    ? data as { count?: number | string; questions?: unknown }
    : {};
  const rows = Array.isArray(payload.questions)
    ? payload.questions as QuestionRow[]
    : [];
  const questions = rows.map(mapQuestion).sort(compareJambQuestionOrder);
  const count = Number(payload.count ?? 0);

  assertJambUserUnchanged(userId);
  const pageEntry: SearchCacheEntry = {
    userId,
    loadedAt: Date.now(),
    questions,
    count: Number.isFinite(count) ? count : questions.length,
  };

  // A zero-row response is not cached. If entitlement/session restoration or
  // a transient server issue caused it, the next render can retry immediately.
  if (questions.length > 0) {
    if (jambQuestionSearchCache.size >= JAMB_QUESTION_SEARCH_CACHE_MAX_ENTRIES) {
      const oldestKey = jambQuestionSearchCache.keys().next().value;
      if (oldestKey) jambQuestionSearchCache.delete(oldestKey);
    }
    jambQuestionSearchCache.set(cacheKey, pageEntry);
  }

  return { questions: pageEntry.questions, count: pageEntry.count };
}

export async function searchJambQuestionsGlobal(args: {
  search: string;
  offset?: number;
  limit?: number;
  signal?: AbortSignal;
}): Promise<{ questions: JambQuestion[]; count: number }> {
  const normalizedSearch = args.search.trim();
  if (!normalizedSearch) return { questions: [], count: 0 };

  const userId = await requireJambSession();
  const safeOffset = Math.max(0, Math.floor(args.offset ?? 0));
  const safeLimit = Math.max(1, Math.min(100, Math.floor(args.limit ?? 60)));
  const cacheKey = [
    "global",
    userId,
    normalizedSearch.toLocaleLowerCase(),
    safeOffset,
    safeLimit,
  ].join("|");
  const cached = jambQuestionSearchCache.get(cacheKey);
  const now = Date.now();
  const entry = cached && now - cached.loadedAt < JAMB_QUESTION_SEARCH_CACHE_TTL_MS
    ? cached
    : undefined;
  if (entry) return { questions: entry.questions, count: entry.count };

  const timeoutFactory = (AbortSignal as unknown as {
    timeout?: (milliseconds: number) => AbortSignal;
  }).timeout;
  const anyFactory = (AbortSignal as unknown as {
    any?: (signals: AbortSignal[]) => AbortSignal;
  }).any;
  const timeoutSignal = typeof timeoutFactory === "function" ? timeoutFactory(15_000) : undefined;
  const requestSignal = args.signal && timeoutSignal
    ? (typeof anyFactory === "function" ? anyFactory([args.signal, timeoutSignal]) : args.signal)
    : args.signal ?? timeoutSignal;

  const rpcRequest = supabase.rpc("search_jamb_past_questions_global", {
    p_search: normalizedSearch,
    p_offset: safeOffset,
    p_limit: safeLimit,
  });
  const boundedRequest = requestSignal
    && typeof (rpcRequest as { abortSignal?: unknown }).abortSignal === "function"
    ? (rpcRequest as unknown as { abortSignal: (signal: AbortSignal) => typeof rpcRequest })
        .abortSignal(requestSignal)
    : rpcRequest;
  const { data, error } = await boundedRequest;

  if (error) {
    if (
      error.code === "PGRST202" ||
      /could not find the function .*search_jamb_past_questions_global/i.test(error.message ?? "")
    ) {
      throw new JambSchemaUnavailableError("The JAMB question search migration has not been applied yet.");
    }
    if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
    throw error;
  }

  const payload = data && typeof data === "object"
    ? data as { count?: number | string; questions?: unknown }
    : {};
  const rows = Array.isArray(payload.questions)
    ? payload.questions as QuestionRow[]
    : [];
  const questions = rows.map(mapQuestion);
  const rawCount = Number(payload.count ?? questions.length);
  const count = Number.isFinite(rawCount) ? rawCount : questions.length;

  assertJambUserUnchanged(userId);
  const pageEntry: SearchCacheEntry = {
    userId,
    loadedAt: Date.now(),
    questions,
    count,
  };
  if (questions.length > 0) {
    if (jambQuestionSearchCache.size >= JAMB_QUESTION_SEARCH_CACHE_MAX_ENTRIES) {
      const oldestKey = jambQuestionSearchCache.keys().next().value;
      if (oldestKey) jambQuestionSearchCache.delete(oldestKey);
    }
    jambQuestionSearchCache.set(cacheKey, pageEntry);
  }
  return { questions, count };
}

export async function getJambPublishedQuestionById(questionId: string): Promise<JambQuestion | null> {
  const userId = await requireJambSession();
  const { data, error } = await supabase
    .from("study_questions")
    .select(QUESTION_COLUMNS)
    .eq("id", questionId)
    .eq("exam_program_id", "jamb")
    .eq("review_status", JAMB_STUDENT_QUESTION_VISIBILITY.review_status)
    .eq("hidden", JAMB_STUDENT_QUESTION_VISIBILITY.hidden)
    .maybeSingle();

  if (isMissingJambSchema(error)) throw new JambSchemaUnavailableError();
  if (error) throw error;
  assertJambUserUnchanged(userId);
  return data ? mapQuestion(data as unknown as QuestionRow) : null;
}

/** The public question projection deliberately does not select answer keys or explanations. */
export function toSafeJambQuestionPayload(question: JambQuestion) {
  return {
    id: question.id,
    subject: question.subject,
    year: question.year,
    category: question.category,
    question: question.question,
    options: question.options,
    topic: question.topic ?? null,
    imageUrl: question.imageUrl ?? null,
    imageUrls: question.imageUrls,
    imagePosition: question.imagePosition ?? null,
    sourceReference: question.sourceReference ?? null,
  };
}
