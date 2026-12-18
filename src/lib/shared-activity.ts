import { Capacitor } from "@capacitor/core";
import type { ExamProgramId } from "@/lib/exam-program";
import { GROUP_INVITE_PUBLIC_HOST } from "@/lib/group-invite";
import type { MCQOption, Subject } from "@/types/question";
import type { StudyCategory, StudyQuestion } from "@/types/study-questions";
import type { JambQuestion } from "@/lib/jamb-question-service";
import { supabase } from "@/integrations/supabase/client";

export const SHARED_ACTIVITY_MESSAGE_TYPE = "shared_activity";
export const SHARED_ACTIVITY_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;
export const SHARED_ACTIVITY_PUBLIC_PATH = "/shared-activity";

export interface SharedChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface SharedActivityOwner {
  id: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface SharedActivityQuestion {
  id: string;
  number: number;
  subject: string;
  year: number;
  category?: string;
  topic?: string;
  prompt: string;
  options?: MCQOption[];
  imageUrl?: string;
  imageUrls?: string[];
  imagePosition?: string;
  selectedAnswer?: string | null;
  correctAnswer?: string | null;
  isCorrect?: boolean | null;
  isGradable?: boolean;
  explanation?: string | null;
  explanationImages?: string[];
  answerGuide?: string | null;
  theoryAnswer?: string | null;
  sourceReference?: string | null;
}

export interface SharedActivitySnapshot {
  version: 1;
  examProgramId: ExamProgramId;
  subject: string;
  subjectLabel: string;
  year: number | null;
  category?: StudyCategory | null;
  title: string;
  createdAt: string;
  owner: SharedActivityOwner;
  questions: SharedActivityQuestion[];
  aiChats: Record<string, SharedChatMessage[]>;
  stats: {
    total: number;
    answered: number;
    gradable: number;
    correct: number;
  };
}

export interface SharedActivityRecord {
  id: string;
  owner_id: string;
  exam_program_id: ExamProgramId;
  subject: string;
  year: number | null;
  category: string | null;
  title: string;
  snapshot: SharedActivitySnapshot;
  share_token: string;
  created_at: string;
}

type SharedQueryResult = { data: unknown; error: unknown };
type SharedQueryBuilder = PromiseLike<SharedQueryResult> & {
  insert: (values: Record<string, unknown>) => SharedQueryBuilder;
  select: (columns?: string) => SharedQueryBuilder;
  eq: (column: string, value: unknown) => SharedQueryBuilder;
  order: (column: string, options?: { ascending?: boolean }) => SharedQueryBuilder;
  single: () => PromiseLike<SharedQueryResult>;
  maybeSingle: () => PromiseLike<SharedQueryResult>;
};
type SharedActivityClient = {
  from: (table: string) => SharedQueryBuilder;
  rpc: (
    functionName: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<SharedQueryResult>;
};

const sharedDb = supabase as unknown as SharedActivityClient;

function sanitizeChats(
  chats: Record<string, Array<{ role: "user" | "assistant"; content: string }>> | undefined,
): Record<string, SharedChatMessage[]> {
  const safe: Record<string, SharedChatMessage[]> = {};
  for (const [questionId, messages] of Object.entries(chats ?? {})) {
    const cleaned = (messages ?? [])
      .map((message) => ({
        role: message.role,
        content: typeof message.content === "string" ? message.content.trim() : "",
      }))
      .filter((message) => message.content.length > 0);
    if (cleaned.length > 0) safe[questionId] = cleaned;
  }
  return safe;
}

function makeStats(questions: SharedActivityQuestion[]) {
  return {
    total: questions.length,
    answered: questions.filter((question) => Boolean(question.selectedAnswer)).length,
    gradable: questions.filter((question) => question.isGradable !== false && question.isCorrect !== null && question.isCorrect !== undefined).length,
    correct: questions.filter((question) => question.isCorrect === true).length,
  };
}

export function buildJupebActivitySnapshot(input: {
  questions: StudyQuestion[];
  subject: Subject;
  subjectLabel: string;
  year: number;
  category: StudyCategory;
  answers: Record<string, string>;
  results?: Array<{ questionId: string; answer: string; isCorrect: boolean; isGradable?: boolean }>;
  aiChats?: Record<string, Array<{ role: "user" | "assistant"; content: string }>>;
  owner: SharedActivityOwner;
  title: string;
}): SharedActivitySnapshot {
  const resultByQuestion = new Map(
    (input.results ?? []).map((result) => [result.questionId, result]),
  );
  const questions: SharedActivityQuestion[] = input.questions.map((question, index) => {
    const answer = input.answers[question.id] ?? "";
    const result = resultByQuestion.get(question.id);
    // Answer keys and explanations are only embedded for questions the sharer
    // actually attempted and that grade against a checked key — mirroring the
    // JAMB snapshot. Unattempted questions must not leak the full year key.
    const checked = Boolean(answer) && (result?.isGradable ?? Boolean(question.correctAnswer));
    return {
      id: question.id,
      number: index + 1,
      subject: question.subject,
      year: question.year,
      category: question.category,
      topic: question.topic,
      prompt: question.question,
      options: question.options,
      imageUrl: question.imageUrl,
      imageUrls: question.imageUrls,
      imagePosition: question.imagePosition,
      selectedAnswer: answer || null,
      correctAnswer: checked ? question.correctAnswer ?? null : null,
      isCorrect: answer ? (result?.isCorrect ?? null) : null,
      isGradable: checked,
      explanation: checked ? question.explanation ?? null : null,
      answerGuide: answer ? question.answerGuide ?? null : null,
      theoryAnswer: question.category === "objective" ? null : (answer || null),
    };
  });

  return {
    version: 1,
    examProgramId: "jupeb",
    subject: input.subject,
    subjectLabel: input.subjectLabel,
    year: input.year,
    category: input.category,
    title: input.title,
    createdAt: new Date().toISOString(),
    owner: input.owner,
    questions,
    aiChats: sanitizeChats(input.aiChats),
    stats: makeStats(questions),
  };
}

export function buildJambActivitySnapshot(input: {
  questions: JambQuestion[];
  subject: string;
  subjectLabel: string;
  year: number | null;
  answers: Record<string, string>;
  feedbacks: Record<string, {
    gradable: boolean;
    isCorrect?: boolean;
    correctOption?: string;
    explanation?: string;
    explanationImages?: string[];
  }>;
  aiChats?: Record<string, Array<{ role: "user" | "assistant"; content: string }>>;
  owner: SharedActivityOwner;
  title: string;
}): SharedActivitySnapshot {
  const questions: SharedActivityQuestion[] = input.questions.map((question, index) => {
    const answer = input.answers[question.id] ?? "";
    const feedback = input.feedbacks[question.id];
    // Only attempted questions may carry a checked key; an unattempted
    // question must never leak the verified answer or explanation.
    const graded = Boolean(answer) && feedback?.gradable === true;
    return {
      id: question.id,
      number: index + 1,
      subject: question.subject,
      year: question.year,
      category: question.category,
      topic: question.topic,
      prompt: question.question,
      options: question.options,
      imageUrl: question.imageUrl,
      imageUrls: question.imageUrls,
      imagePosition: question.imagePosition,
      selectedAnswer: answer || null,
      correctAnswer: graded ? feedback.correctOption ?? null : null,
      isCorrect: graded ? feedback.isCorrect === true : null,
      isGradable: graded,
      explanation: graded ? feedback.explanation ?? null : null,
      explanationImages: graded ? feedback.explanationImages : undefined,
      sourceReference: question.sourceReference ?? null,
    };
  });

  return {
    version: 1,
    examProgramId: "jamb",
    subject: input.subject,
    subjectLabel: input.subjectLabel,
    year: input.year,
    category: "objective",
    title: input.title,
    createdAt: new Date().toISOString(),
    owner: input.owner,
    questions,
    aiChats: sanitizeChats(input.aiChats),
    stats: makeStats(questions),
  };
}

export function ownerFromUser(
  user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null } | null | undefined,
): SharedActivityOwner {
  const metadata = user?.user_metadata ?? {};
  const metadataName =
    (typeof metadata.full_name === "string" && metadata.full_name.trim()) ||
    (typeof metadata.name === "string" && metadata.name.trim()) ||
    (typeof metadata.display_name === "string" && metadata.display_name.trim()) ||
    "";
  const metadataAvatar =
    (typeof metadata.avatar_url === "string" && metadata.avatar_url.trim()) || null;
  return {
    id: user?.id ?? "anonymous",
    displayName: metadataName || user?.email?.split("@")[0] || "Rutex learner",
    avatarUrl: metadataAvatar,
  };
}

/**
 * Defensive normalization for snapshots read back from the database. RLS only
 * allows the owner to INSERT and there is no UPDATE policy, but any object
 * can be inserted, so readers must never trust the shape (chat bubbles and
 * the public page render fields like `questions` unconditionally).
 */
export function normalizeSharedActivitySnapshot(raw: unknown): SharedActivitySnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Partial<SharedActivitySnapshot> & Record<string, unknown>;
  if (!Array.isArray(value.questions)) return null;

  const rawQuestions: unknown[] = value.questions;
  const questions: SharedActivityQuestion[] = rawQuestions
    .filter((question): question is Record<string, unknown> =>
      Boolean(question) &&
      typeof question === "object" &&
      !Array.isArray(question) &&
      (typeof (question as Record<string, unknown>).prompt === "string" ||
        typeof (question as Record<string, unknown>).id === "string"))
    .map((question, index) => ({
      ...(question as unknown as SharedActivityQuestion),
      id: typeof question.id === "string" && question.id ? question.id : `q${index + 1}`,
      number: typeof question.number === "number" && Number.isFinite(question.number)
        ? question.number
        : index + 1,
      prompt: typeof question.prompt === "string" ? question.prompt : "",
      options: Array.isArray(question.options) ? question.options : undefined,
    }));

  const ownerRaw = (value.owner && typeof value.owner === "object" ? value.owner : {}) as
    Partial<SharedActivityOwner>;
  const owner: SharedActivityOwner = {
    id: typeof ownerRaw.id === "string" ? ownerRaw.id : "",
    displayName: typeof ownerRaw.displayName === "string" ? ownerRaw.displayName : null,
    avatarUrl: typeof ownerRaw.avatarUrl === "string" ? ownerRaw.avatarUrl : null,
  };

  const examProgramId: ExamProgramId = value.examProgramId === "jamb" ? "jamb" : "jupeb";
  const year = typeof value.year === "number" && Number.isFinite(value.year) ? value.year : null;

  return {
    version: 1,
    examProgramId,
    subject: typeof value.subject === "string" && value.subject ? value.subject : "general",
    subjectLabel: typeof value.subjectLabel === "string" && value.subjectLabel
      ? value.subjectLabel
      : "Past questions",
    year,
    category: typeof value.category === "string" ? value.category : null,
    title: typeof value.title === "string" && value.title.trim() ? value.title : "Shared year activity",
    createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
    owner,
    questions,
    aiChats: sanitizeChats(value.aiChats as SharedActivitySnapshot["aiChats"] | undefined),
    stats: makeStats(questions),
  };
}

export async function createSharedActivity(
  snapshot: SharedActivitySnapshot,
  ownerId: string,
): Promise<SharedActivityRecord> {
  let owner = snapshot.owner;
  try {
    const { data: profile } = await supabase
      .from("profiles")
      .select("display_name, avatar_url")
      .eq("user_id", ownerId)
      .maybeSingle();
    if (profile) {
      owner = {
        id: ownerId,
        displayName: profile.display_name ?? owner.displayName,
        avatarUrl: profile.avatar_url ?? owner.avatarUrl,
      };
    }
  } catch {
    // The auth metadata fallback is still useful when the profile read fails.
  }

  const enriched: SharedActivitySnapshot = { ...snapshot, owner };
  const { data, error } = await sharedDb
    .from("shared_year_activities")
    .insert({
      owner_id: ownerId,
      exam_program_id: snapshot.examProgramId,
      subject: snapshot.subject,
      year: snapshot.year,
      category: snapshot.category ?? null,
      title: snapshot.title,
      snapshot: enriched,
    })
    .select("*")
    .single();

  if (error) throw error;
  return data as SharedActivityRecord;
}

export async function getSharedActivityById(id: string): Promise<SharedActivityRecord | null> {
  const { data, error } = await sharedDb
    .from("shared_year_activities")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  const record = data as SharedActivityRecord | null;
  if (!record) return null;
  const snapshot = normalizeSharedActivitySnapshot(record.snapshot);
  if (!snapshot) throw new Error("This shared activity is damaged or no longer available.");
  return { ...record, snapshot };
}

export async function getSharedActivityByToken(token: string): Promise<SharedActivityRecord | null> {
  const safeToken = normalizeSharedActivityToken(token);
  if (!safeToken) return null;
  const { data, error } = await sharedDb.rpc("get_shared_year_activity_by_token", {
    p_token: safeToken,
  });
  if (error) throw error;
  const record = data as SharedActivityRecord | null;
  if (!record) return null;
  const snapshot = normalizeSharedActivitySnapshot(record.snapshot);
  if (!snapshot) throw new Error("This shared activity is damaged or no longer available.");
  return { ...record, snapshot };
}

export async function loadSharedActivityChat(
  activityId: string,
  viewerId: string,
  questionId: string,
): Promise<SharedChatMessage[]> {
  const { data, error } = await sharedDb
    .from("shared_activity_ai_messages")
    .select("role, content, created_at")
    .eq("shared_activity_id", activityId)
    .eq("viewer_id", viewerId)
    .eq("question_id", questionId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as Array<{ role: "user" | "assistant"; content: string }>)
    .map((message) => ({ role: message.role, content: message.content }));
}

export async function saveSharedActivityChatMessage(input: {
  activityId: string;
  viewerId: string;
  questionId: string;
  role: "user" | "assistant";
  content: string;
}): Promise<void> {
  if (!input.content.trim()) return;
  const { error } = await sharedDb.from("shared_activity_ai_messages").insert({
    shared_activity_id: input.activityId,
    viewer_id: input.viewerId,
    question_id: input.questionId,
    role: input.role,
    content: input.content,
  });
  if (error) throw error;
}

export function normalizeSharedActivityToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim().toLowerCase();
  return SHARED_ACTIVITY_TOKEN_PATTERN.test(token) ? token : null;
}

export function buildSharedActivityPath(token: string): string {
  const safeToken = normalizeSharedActivityToken(token);
  return safeToken ? `${SHARED_ACTIVITY_PUBLIC_PATH}/${safeToken}` : SHARED_ACTIVITY_PUBLIC_PATH;
}

export function resolveSharedActivityOrigin(explicitOrigin?: string): string {
  const configured =
    (typeof explicitOrigin === "string" && explicitOrigin.trim()) ||
    import.meta.env.VITE_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  if (typeof window === "undefined" || Capacitor.isNativePlatform()) {
    return `https://${GROUP_INVITE_PUBLIC_HOST}`;
  }
  return window.location.origin.replace(/\/+$/, "");
}

export function buildSharedActivityUrl(
  token: string,
  options: { origin?: string; conversationId?: string; groupInviteToken?: string } = {},
): string {
  const origin = resolveSharedActivityOrigin(options.origin);
  const path = buildSharedActivityPath(token);
  const params = new URLSearchParams();
  if (options.conversationId) params.set("conversation", options.conversationId);
  if (options.groupInviteToken) params.set("group_invite", options.groupInviteToken);
  const query = params.toString();
  return `${origin}${path}${query ? `?${query}` : ""}`;
}

export function buildSharedActivityAppUrl(
  token: string,
  scheme = "com.rutex.jupebmaster",
  context: { conversationId?: string; groupInviteToken?: string } = {},
): string {
  const safeToken = normalizeSharedActivityToken(token);
  const cleanScheme = typeof scheme === "string" ? scheme.trim().replace(/:$/, "") : "";
  if (!safeToken || !cleanScheme) return "";
  const params = new URLSearchParams();
  if (context.conversationId) params.set("conversation", context.conversationId);
  if (context.groupInviteToken) params.set("group_invite", context.groupInviteToken);
  const query = params.toString();
  return `${cleanScheme}://shared-activity/${safeToken}${query ? `?${query}` : ""}`;
}
