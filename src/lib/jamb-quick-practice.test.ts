import { describe, expect, it } from "vitest";
import { JAMB_QUESTION_BANK_SUBJECTS } from "@/lib/jamb-config";
import {
  buildJambQuickPracticeRequest,
  JAMB_QUICK_PRACTICE_QUESTION_COUNT,
} from "@/lib/jamb-quick-practice";

describe("JAMB dashboard quick practice", () => {
  it.each(JAMB_QUESTION_BANK_SUBJECTS)(
    "builds a server-backed 10-question practice request for %s",
    (subject) => {
      const request = buildJambQuickPracticeRequest(subject, "quick-practice-test-key");

      expect(request).toEqual({
        action: "create",
        exam_program_id: "jamb",
        subject,
        question_count: 10,
        attempt_kind: "subject_practice",
        idempotency_key: "quick-practice-test-key",
        require_gradable_questions: true,
      });
      expect(request).not.toHaveProperty("questions");
      expect(request).not.toHaveProperty("correct_answer");
      expect(request).not.toHaveProperty("answer_key");
    },
  );

  it("uses a fixed short-practice question count", () => {
    expect(JAMB_QUICK_PRACTICE_QUESTION_COUNT).toBe(10);
  });

  it("rejects an empty idempotency key", () => {
    expect(() => buildJambQuickPracticeRequest("physics", "  ")).toThrow(
      "A quick-practice request key is required.",
    );
  });

  it("trims the idempotency key before sending it", () => {
    expect(buildJambQuickPracticeRequest("chemistry", "  request-1  ").idempotency_key)
      .toBe("request-1");
  });
});
