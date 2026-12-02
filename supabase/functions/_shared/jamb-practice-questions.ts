export interface JambPracticeOptionLabel {
  label: string;
}

export interface JambPracticeAnswerKey {
  question_id: string;
  correct_answer: string | null;
  review_status: string;
}

/**
 * Return only question IDs that have an explicitly approved answer key which
 * points to an option present in that question. This keeps draft/unreviewed
 * keys out of scored JAMB attempts, even when the question itself is published.
 */
export function getGradableJambPracticeQuestionIds(
  optionsByQuestionId: ReadonlyMap<string, readonly JambPracticeOptionLabel[]>,
  answerKeys: readonly JambPracticeAnswerKey[],
): Set<string> {
  const gradableIds = new Set<string>();

  for (const key of answerKeys) {
    const questionId = String(key.question_id ?? "").trim();
    const correctAnswer = String(key.correct_answer ?? "").trim().toUpperCase();
    if (!questionId || key.review_status !== "approved" || !/^[A-E]$/.test(correctAnswer)) {
      continue;
    }

    const options = optionsByQuestionId.get(questionId);
    if (!options?.some((option) => String(option.label ?? "").trim().toUpperCase() === correctAnswer)) {
      continue;
    }
    gradableIds.add(questionId);
  }

  return gradableIds;
}
