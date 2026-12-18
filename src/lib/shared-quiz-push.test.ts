import { describe, expect, it } from "vitest";
import { buildSharedQuizPushMessage } from "../../supabase/functions/_shared/shared-quiz-push";

const input = {
  quizId: "11111111-1111-4111-8111-111111111111",
  quizTitle: "Physics Final Prep",
  shareToken: "a".repeat(64),
  attemptId: "22222222-2222-4222-8222-222222222222",
  attendeeName: "Ada",
  score: 50,
  status: "submitted" as const,
};

describe("shared quiz push copy", () => {
  it("builds an actionable submitted notification", () => {
    const message = buildSharedQuizPushMessage(input);
    expect(message.title).toBe("CBT submitted");
    expect(message.body).toContain("Ada");
    expect(message.body).toContain("scored 50%");
    expect(message.data.type).toBe("shared_quiz_submission");
    expect(message.data.url).toBe(`/shared-quiz/${input.shareToken}`);
    expect(message.data.quiz_token).toBe(input.shareToken);
    expect(message.data.attempt_id).toBe(input.attemptId);
  });

  it("distinguishes time-up attempts and omits scores when unavailable", () => {
    const message = buildSharedQuizPushMessage({
      ...input,
      status: "expired",
      score: null,
    });
    expect(message.title).toBe("CBT time up");
    expect(message.body).toContain("time ran out");
    expect(message.body).not.toContain("scored");
  });

  it("falls back cleanly for empty learner names and quiz titles", () => {
    const message = buildSharedQuizPushMessage({
      ...input,
      attendeeName: "  ",
      quizTitle: "",
      score: 0,
    });
    expect(message.body).toContain("A learner");
    expect(message.body).toContain("your CBT practice");
    expect(message.body).toContain("scored 0%");
  });
});
