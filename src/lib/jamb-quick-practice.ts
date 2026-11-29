import type { JambSubject } from "@/lib/jamb-config";

/**
 * Quick Actions create a short, single-subject attempt on the trusted server.
 * The server selects published question snapshots and scores only approved
 * answer keys; the browser never constructs questions or receives answer keys.
 */
export const JAMB_QUICK_PRACTICE_QUESTION_COUNT = 10 as const;

export interface JambQuickPracticeRequest {
  action: "create";
  exam_program_id: "jamb";
  subject: JambSubject;
  question_count: typeof JAMB_QUICK_PRACTICE_QUESTION_COUNT;
  attempt_kind: "subject_practice";
  idempotency_key: string;
  require_gradable_questions: true;
}

export function buildJambQuickPracticeRequest(
  subject: JambSubject,
  idempotencyKey: string,
): JambQuickPracticeRequest {
  const key = idempotencyKey.trim();
  if (!key) throw new Error("A quick-practice request key is required.");

  return {
    action: "create",
    exam_program_id: "jamb",
    subject,
    question_count: JAMB_QUICK_PRACTICE_QUESTION_COUNT,
    attempt_kind: "subject_practice",
    idempotency_key: key,
    require_gradable_questions: true,
  };
}
