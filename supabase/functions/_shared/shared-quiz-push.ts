/**
 * Pure copy builder for the owner notification sent when an attendee finishes
 * a shared CBT practice. Kept free of Deno APIs so it can be unit-tested.
 */

export interface SharedQuizPushInput {
  quizId: string;
  quizTitle: string;
  shareToken: string;
  attemptId: string;
  attendeeName: string | null;
  score: number | null;
  status: "submitted" | "expired";
}

export interface SharedQuizPushMessage {
  title: string;
  body: string;
  data: Record<string, string>;
}

function cleanLine(value: string, maxLength: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function buildSharedQuizPushMessage(input: SharedQuizPushInput): SharedQuizPushMessage {
  const attendee = cleanLine(input.attendeeName || "A learner", 60) || "A learner";
  const quizTitle = cleanLine(input.quizTitle || "your CBT practice", 90) || "your CBT practice";
  const scoreText = typeof input.score === "number" && Number.isFinite(input.score)
    ? ` scored ${Math.round(input.score)}%`
    : "";
  const expired = input.status === "expired";
  const title = expired ? "CBT time up" : "CBT submitted";
  const body = expired
    ? `${attendee}'s time ran out on "${quizTitle}"${scoreText}. Tap to view the score.`
    : `${attendee}${scoreText} on "${quizTitle}". Tap to view the scores.`;
  return {
    title: cleanLine(title, 120),
    body: cleanLine(body, 240),
    data: {
      type: "shared_quiz_submission",
      quiz_id: input.quizId,
      quiz_token: input.shareToken,
      attempt_id: input.attemptId,
      url: `/shared-quiz/${input.shareToken}`,
      title: cleanLine(title, 120),
      body: cleanLine(body, 240),
    },
  };
}
