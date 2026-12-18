import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { CORS_HEADERS } from "../_shared/jamb-http.ts";
import {
  answerOptionsForQuestion,
  buildCanonicalSharedQuiz,
  gradeSharedQuiz,
  sanitizeAnswerMap,
  sanitizePublicQuestions,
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

async function readCaller(
  supabase: SupabaseClient,
  request: Request,
): Promise<{ id: string; user_metadata?: Record<string, unknown>; email?: string | null } | null> {
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;
  const token = authorization.slice(7).trim();
  if (!token) return null;
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return null;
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
    const caller = await readCaller(supabase, request);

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
        return reply({ error: error?.message ?? "Could not create this shared quiz." }, 500);
      }
      const quiz = data as QuizRow;
      return reply({ quiz: publicQuizMeta(quiz) });
    }

    if (action === "load") {
      const quiz = await findQuiz(supabase, body);
      if (!quiz) return reply({ error: "This shared CBT practice was not found or is no longer available." }, 404);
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
      if (caller.id === quiz.owner_id) {
        return reply({ error: "This is your shared CBT practice. View the scores instead of attempting it." }, 409);
      }

      let attempt = await readAttemptForAttendee(supabase, quiz.id, caller.id);
      if (!attempt) {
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
          return reply({ error: error?.message ?? "Could not start this CBT practice." }, 500);
        } else {
          attempt = data as AttemptRow;
        }
      }
      if (!attempt) return reply({ error: "Could not start this CBT practice." }, 500);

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
      if (quizError || !quizData) return reply({ error: "This shared quiz is no longer available." }, 404);
      const quiz = quizData as QuizRow;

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
      if (saveError) return reply({ error: saveError.message }, 500);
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
      if (quizError || !quizData) return reply({ error: "This shared quiz is no longer available." }, 404);
      const quiz = quizData as QuizRow;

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

      const effectiveAttempts: AttemptRow[] = [];
      for (const row of (attemptRows ?? []) as AttemptRow[]) {
        const effective = await expireIfNeeded(supabase, quiz, row);
        effectiveAttempts.push(effective.attempt);
      }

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
        server_now: new Date().toISOString(),
      });
    }

    return reply({ error: "Unsupported shared-quiz action." }, 400);
  } catch (error) {
    console.error("[shared-quizzes]", String(error).slice(0, 500));
    return reply({ error: error instanceof Error ? error.message : "Unexpected shared quiz error." }, 500);
  }
});
