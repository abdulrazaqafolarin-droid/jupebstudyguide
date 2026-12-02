import { createClient } from "npm:@supabase/supabase-js@2";
import {
  formatQuestionForEmbedding,
} from "../_shared/question-retrieve.ts";
import {
  generateEmbeddingBatch,
  lastEmbedError,
  resolveEmbedKeys,
} from "../_shared/textbook-embed.ts";

/**
 * Service-role backfill worker.
 *
 * This is an internal operational endpoint, not a learner API: it only accepts
 * the project service-role key. It bulk-indexes the JAMB question bank and
 * builds the JAMB syllabus knowledge base used by the tutor's RAG retrieval.
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-backfill-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const JAMB_SUBJECT_LABELS: Record<string, string> = {
  use_of_english: "Use of English",
  mathematics: "Mathematics",
  physics: "Physics",
  chemistry: "Chemistry",
  biology: "Biology",
  agricultural_science: "Agricultural Science",
  geography: "Geography",
  economics: "Economics",
  commerce: "Commerce",
  accounts: "Principles of Accounts",
  government: "Government",
  literature_in_english: "Literature in English",
  history: "History",
  crk: "Christian Religious Knowledge",
  irk: "Islamic Religious Knowledge",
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

interface ClaimedJob {
  question_id: string;
  requested_at: string;
  attempts: number;
}

interface QuestionRow {
  id: string;
  exam_program_id: "jupeb" | "jamb";
  review_status: string;
  subject: string;
  year: number;
  category: string;
  question: string | null;
  options: unknown;
  correct_answer: string | null;
  explanation: string | null;
  hidden: boolean;
  updated_at: string;
}

interface SyllabusTopicRow {
  id: string;
  subject_code: string;
  topic_code: string;
  title: string;
  description: string | null;
  objectives: unknown;
  parent_topic_id: string | null;
  sort_order: number;
  source_ref: string | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
}

function clampContent(text: string, max = 6000): string {
  const trimmed = text.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

async function retryJob(
  admin: ReturnType<typeof createClient>,
  job: ClaimedJob,
  message: string,
): Promise<void> {
  const delaySeconds = Math.min(3600, 30 * (2 ** Math.min(Math.max(job.attempts - 1, 0), 6)));
  await admin
    .from("study_question_embedding_jobs")
    .update({
      locked_at: null,
      next_attempt_at: new Date(Date.now() + delaySeconds * 1000).toISOString(),
      last_error: message.slice(0, 300),
    })
    .eq("question_id", job.question_id)
    .eq("requested_at", job.requested_at);
}

async function questionStatus(admin: ReturnType<typeof createClient>) {
  const [jambQuestions, jambEmbeddings, jobs, syllabusChunks, pendingSyllabus] = await Promise.all([
    admin.from("study_questions").select("id", { count: "exact", head: true })
      .eq("exam_program_id", "jamb").eq("hidden", false),
    admin.from("study_question_embeddings").select("question_id", { count: "exact", head: true }),
    admin.from("study_question_embedding_jobs").select("question_id", { count: "exact", head: true }),
    admin.from("textbook_chunks").select("id", { count: "exact", head: true }),
    admin.from("textbook_chunks").select("id", { count: "exact", head: true }).is("embedding", null),
  ]);
  return {
    jamb_questions: jambQuestions.count ?? 0,
    embeddings_stored: jambEmbeddings.count ?? 0,
    queued_jobs: jobs.count ?? 0,
    syllabus_chunks: syllabusChunks.count ?? 0,
    syllabus_chunks_pending_embedding: pendingSyllabus.count ?? 0,
  };
}

async function processQuestions(
  admin: ReturnType<typeof createClient>,
  limit: number,
  embedKeys: string[],
) {
  const { data: claimedRows, error: claimError } = await admin.rpc(
    "claim_study_question_embedding_jobs",
    { p_limit: limit },
  );
  if (claimError) throw new Error(`claim failed: ${claimError.message}`);
  const jobs = (claimedRows ?? []) as ClaimedJob[];
  if (jobs.length === 0) {
    return { claimed: 0, indexed: 0, failed: 0 };
  }

  const ids = jobs.map((job) => job.question_id);
  const { data: questionRows, error: questionError } = await admin
    .from("study_questions")
    .select("id, exam_program_id, review_status, subject, year, category, question, options, correct_answer, explanation, hidden, updated_at")
    .in("id", ids)
    .eq("hidden", false)
    .eq("review_status", "published");
  if (questionError || !questionRows) {
    for (const job of jobs) await retryJob(admin, job, questionError?.message ?? "read failed");
    throw new Error(questionError?.message ?? "could not read questions");
  }

  const byId = new Map((questionRows as QuestionRow[]).map((row) => [row.id, row]));
  const indexedIds: string[] = [];
  const failed: Array<{ question_id: string; error: string }> = [];

  const pending = jobs.filter((job) => byId.has(job.question_id));
  for (const job of jobs) {
    if (!byId.has(job.question_id)) {
      await retryJob(admin, job, "question not published or not visible");
    }
  }

  const texts = pending.map((job) => formatQuestionForEmbedding(byId.get(job.question_id)!));
  const vectors = await generateEmbeddingBatch(texts, embedKeys, "RETRIEVAL_DOCUMENT");

  // If every embedding in the page failed, the whole key pool is rate-limited.
  // Release the page without burning it so the operator can pause, reset the
  // pool when quota returns, and resume from the same questions.
  if (pending.length > 0 && vectors.every((vector) => !vector)) {
    const pendingIds = pending.map((job) => job.question_id);
    await admin
      .from("study_question_embedding_jobs")
      .update({
        locked_at: null,
        next_attempt_at: new Date(Date.now() + 5 * 60_000).toISOString(),
        last_error: "embedding quota exhausted; page released",
      })
      .in("question_id", pendingIds);
    return {
      claimed: jobs.length,
      indexed: 0,
      failed: 0,
      quota_exhausted: true,
      embed_error: lastEmbedError,
    };
  }

  const embeddingRows: Array<{
    question_id: string;
    embedding: string;
    source_updated_at: string;
  }> = [];
  pending.forEach((job, index) => {
    const vector = vectors[index];
    const question = byId.get(job.question_id)!;
    if (!vector) {
      failed.push({ question_id: job.question_id, error: "embedding unavailable" });
      return;
    }
    embeddingRows.push({
      question_id: job.question_id,
      embedding: `[${vector.join(",")}]`,
      source_updated_at: question.updated_at,
    });
    indexedIds.push(job.question_id);
  });

  if (embeddingRows.length > 0) {
    for (let start = 0; start < embeddingRows.length; start += 100) {
      const { error } = await admin
        .from("study_question_embeddings")
        .upsert(embeddingRows.slice(start, start + 100), { onConflict: "question_id" });
      if (error) throw new Error(`embedding upsert failed: ${error.message}`);
    }
  }

  if (indexedIds.length > 0) {
    const { error } = await admin
      .from("study_question_embedding_jobs")
      .delete()
      .in("question_id", indexedIds);
    if (error) console.error("[jamb-embed-backfill] job delete failed:", error.message);
  }

  for (const job of jobs) {
    const failure = failed.find((entry) => entry.question_id === job.question_id);
    if (failure) await retryJob(admin, job, failure.error);
  }

  return { claimed: jobs.length, indexed: indexedIds.length, failed: failed.length, embed_error: lastEmbedError };
}

function buildSyllabusChunks(topics: SyllabusTopicRow[], examYear: number) {
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const sectionsBySubject = new Map<string, SyllabusTopicRow[]>();
  for (const topic of topics) {
    if (!topic.parent_topic_id) continue;
    const bucket = sectionsBySubject.get(topic.subject_code) ?? [];
    bucket.push(topic);
    sectionsBySubject.set(topic.subject_code, bucket);
  }

  const chunks: Array<{ subject: string; chunkIndex: number; content: string; metadata: Record<string, unknown> }> = [];
  const overviews = topics.filter((topic) => topic.topic_code.endsWith("-overview"));
  const subjects = [...new Set(topics.map((topic) => topic.subject_code))].sort();

  for (const subject of subjects) {
    const label = JAMB_SUBJECT_LABELS[subject] ?? subject;
    const overview = overviews.find((topic) => topic.subject_code === subject);
    const objectives = toStringArray(overview?.objectives);
    if (objectives.length > 0) {
      chunks.push({
        subject,
        chunkIndex: 0,
        content: clampContent(
          [
            `JAMB UTME ${examYear} syllabus — ${label}`,
            "General objectives for this subject:",
            ...objectives.map((objective) => `- ${objective}`),
            `Source: ${overview?.source_ref ?? "JAMB IBASS e-syllabus"}`,
          ].join("\n"),
        ),
        metadata: {
          kind: "syllabus-overview",
          subject,
          exam_year: examYear,
          source_ref: overview?.source_ref ?? null,
        },
      });
    }

    const topicsForSubject = sectionsBySubject.get(subject) ?? [];
    let index = chunks.filter((chunk) => chunk.subject === subject).length;
    for (const topic of topicsForSubject) {
      const parent = topic.parent_topic_id ? byId.get(topic.parent_topic_id) : undefined;
      const topicObjectives = toStringArray(topic.objectives);
      const lines = [
        `JAMB UTME ${examYear} syllabus — ${label}`,
        parent ? `Section: ${parent.title}` : "",
        `Topic ${topic.topic_code.split("-t-").pop()?.replace("-", ".") ?? ""}: ${topic.title}`,
        topic.description ? `Syllabus content:\n${topic.description}` : "",
        topicObjectives.length > 0
          ? `Candidates should be able to:\n${topicObjectives.map((objective) => `- ${objective}`).join("\n")}`
          : "",
        `Source: ${topic.source_ref ?? "JAMB IBASS e-syllabus"}`,
      ].filter(Boolean);
      chunks.push({
        subject,
        chunkIndex: index,
        content: clampContent(lines.join("\n\n")),
        metadata: {
          kind: "syllabus-topic",
          subject,
          section: parent?.title ?? null,
          topic_code: topic.topic_code,
          exam_year: examYear,
          source_ref: topic.source_ref,
        },
      });
      index += 1;
    }
  }
  return chunks;
}

async function setupSyllabus(admin: ReturnType<typeof createClient>) {
  const { data: version, error: versionError } = await admin
    .from("exam_syllabus_versions")
    .select("id, exam_year, version")
    .eq("exam_program_id", "jamb")
    .eq("status", "published")
    .order("exam_year", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (versionError) throw new Error(versionError.message);
  if (!version) throw new Error("no published JAMB syllabus version");

  const { data: topics, error: topicError } = await admin
    .from("exam_syllabus_topics")
    .select("id, subject_code, topic_code, title, description, objectives, parent_topic_id, sort_order, source_ref")
    .eq("syllabus_version_id", version.id)
    .eq("status", "published")
    .order("sort_order", { ascending: true });
  if (topicError) throw new Error(topicError.message);

  const chunks = buildSyllabusChunks((topics ?? []) as SyllabusTopicRow[], version.exam_year);

  // Replace only JAMB-tagged textbooks; JUPEB uploads are untouched.
  const { data: existing } = await admin
    .from("textbooks")
    .select("id")
    .like("subject", "jamb:%");
  const existingIds = (existing ?? []).map((row: { id: string }) => row.id);
  if (existingIds.length > 0) {
    const { error: chunkDeleteError } = await admin
      .from("textbook_chunks")
      .delete()
      .in("textbook_id", existingIds);
    if (chunkDeleteError) throw new Error(chunkDeleteError.message);
    const { error: bookDeleteError } = await admin
      .from("textbooks")
      .delete()
      .in("id", existingIds);
    if (bookDeleteError) throw new Error(bookDeleteError.message);
  }

  const subjects = [...new Set(chunks.map((chunk) => chunk.subject))];
  const bookRows = subjects.map((subject) => ({
    title: `${JAMB_SUBJECT_LABELS[subject] ?? subject} — JAMB UTME ${version.exam_year} syllabus`,
    subject: `jamb:${subject}`,
    level: "jamb",
    created_by: null,
  }));
  const { data: insertedBooks, error: bookError } = await admin
    .from("textbooks")
    .insert(bookRows)
    .select("id, subject");
  if (bookError || !insertedBooks) throw new Error(bookError?.message ?? "textbook insert failed");

  const bookBySubject = new Map(
    (insertedBooks as Array<{ id: string; subject: string }>).map((row) => [row.subject.replace("jamb:", ""), row.id]),
  );
  const chunkRows = chunks.map((chunk) => ({
    textbook_id: bookBySubject.get(chunk.subject),
    chunk_index: chunk.chunkIndex,
    content: chunk.content,
    metadata: chunk.metadata,
  })).filter((row) => Boolean(row.textbook_id));

  for (let start = 0; start < chunkRows.length; start += 200) {
    const { error } = await admin.from("textbook_chunks").insert(chunkRows.slice(start, start + 200));
    if (error) throw new Error(`chunk insert failed: ${error.message}`);
  }

  return {
    version: version.version,
    exam_year: version.exam_year,
    subjects: subjects.length,
    chunks: chunkRows.length,
  };
}

async function embedSyllabus(
  admin: ReturnType<typeof createClient>,
  limit: number,
  embedKeys: string[],
) {
  const { data: books, error: bookError } = await admin
    .from("textbooks")
    .select("id")
    .like("subject", "jamb:%");
  if (bookError) throw new Error(bookError.message);
  const bookIds = (books ?? []).map((row: { id: string }) => row.id);
  if (bookIds.length === 0) return { embedded: 0, remaining: 0 };

  const { data: pending, error } = await admin
    .from("textbook_chunks")
    .select("id, content")
    .in("textbook_id", bookIds)
    .is("embedding", null)
    .order("id", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  const rows = (pending ?? []) as Array<{ id: string; content: string }>;
  if (rows.length === 0) return { embedded: 0, remaining: 0 };

  const vectors = await generateEmbeddingBatch(
    rows.map((row) => row.content),
    embedKeys,
    "RETRIEVAL_DOCUMENT",
    20,
  );
  let embedded = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const vector = vectors[index];
    if (!vector) continue;
    const { error: updateError } = await admin
      .from("textbook_chunks")
      .update({ embedding: `[${vector.join(",")}]` })
      .eq("id", rows[index].id);
    if (updateError) {
      console.error("[jamb-embed-backfill] chunk update failed:", updateError.message);
      continue;
    }
    embedded += 1;
  }

  const { count } = await admin
    .from("textbook_chunks")
    .select("id", { count: "exact", head: true })
    .in("textbook_id", bookIds)
    .is("embedding", null);
  return { embedded, remaining: count ?? 0 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method-not-allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return json({ error: "server-configuration-missing" }, 503);

  const token = req.headers.get("x-backfill-token") || "";
  const expected = Deno.env.get("BACKFILL_TOKEN") || "";
  if (!expected || token !== expected) return json({ error: "backfill-token-required" }, 401);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const payload = await req.json().catch(() => ({})) as {
      action?: unknown;
      limit?: unknown;
    };
    const action = typeof payload.action === "string" ? payload.action : "status";
    const limit = Math.min(Math.max(Number(payload.limit) || 40, 1), 200);
    const embedKeys = await resolveEmbedKeys(
      supabaseUrl,
      serviceKey,
      Deno.env.get("KEY_ENCRYPTION_SECRET"),
    );

    if (action === "status") return json({ ok: true, ...(await questionStatus(admin)) });

    if (action === "questions") {
      if (embedKeys.length === 0) return json({ error: "no-gemini-embedding-key-configured" }, 503);
      const result = await processQuestions(admin, limit, embedKeys);
      return json({ ok: true, ...result, ...(await questionStatus(admin)) });
    }

    if (action === "syllabus-setup") {
      const result = await setupSyllabus(admin);
      return json({ ok: true, ...result, ...(await questionStatus(admin)) });
    }

    if (action === "syllabus-embed") {
      if (embedKeys.length === 0) return json({ error: "no-gemini-embedding-key-configured" }, 503);
      const result = await embedSyllabus(admin, limit, embedKeys);
      return json({ ok: true, ...result, ...(await questionStatus(admin)) });
    }

    return json({ error: "unknown-action" }, 400);
  } catch (error) {
    console.error("[jamb-embed-backfill]", error);
    return json({ error: String(error).slice(0, 300) }, 500);
  }
});
