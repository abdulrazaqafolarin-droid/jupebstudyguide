import { getGradableJambPracticeQuestionIds } from "./jamb-practice-questions.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("only approved keys whose correct option exists make a question gradable", () => {
  const options = new Map([
    ["q1", [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }]],
    ["q2", [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }]],
    ["q3", [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }, { label: "E" }]],
  ]);
  const answerKeys = [
    { question_id: "q1", correct_answer: "b", review_status: "approved" },
    { question_id: "q2", correct_answer: "C", review_status: "needs_review" },
    { question_id: "q3", correct_answer: "F", review_status: "approved" },
    { question_id: "q-missing", correct_answer: "A", review_status: "approved" },
  ];

  const ids = getGradableJambPracticeQuestionIds(options, answerKeys);
  assert(ids.size === 1 && ids.has("q1"), "Only the valid approved key should be selected.");
});

Deno.test("empty approved-key coverage produces no gradable questions", () => {
  const options = new Map([["q1", [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }]]]);
  const ids = getGradableJambPracticeQuestionIds(options, [
    { question_id: "q1", correct_answer: "A", review_status: "needs_review" },
  ]);
  assert(ids.size === 0, "Draft answer keys must never make a question gradable.");
});

Deno.test("an approved answer must reference an option present in that question", () => {
  const options = new Map([["q1", [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }]]]);
  const ids = getGradableJambPracticeQuestionIds(options, [
    { question_id: "q1", correct_answer: "E", review_status: "approved" },
  ]);
  assert(ids.size === 0, "An answer key with a missing option label must be rejected.");
});
