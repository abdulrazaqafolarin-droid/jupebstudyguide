import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  buildWhiteboardGroundingReferences,
  serializeWhiteboardGroundingEvent,
} from "./whiteboard-grounding.ts";

Deno.test("whiteboard grounding keeps only compact verified metadata", () => {
  const references = buildWhiteboardGroundingReferences(
    [
      { textbook_title: "New School Physics for Senior Secondary", content: "Full textbook passage should never leak" },
      { textbook_title: "New School Physics for Senior Secondary", content: "duplicate" },
      { textbook_title: "  " },
      { textbook_title: "A".repeat(200) },
      { textbook_title: "Chemistry Made Easy" },
      { textbook_title: "Fourth Textbook Title" },
    ],
    [
      { subject: "physics", year: 2023, category: "objective", correct_answer: "B", explanation: "secret explanation" },
      { subject: "use_of_english", year: "2021", category: "objective", correct_answer: "A" },
      { subject: "physics", year: 2023, category: "objective" },
      { subject: "", year: "" },
      { subject: "chemistry", year: 2020, category: "theory" },
    ],
  );
  assertEquals(references.length <= 5, true, "total references are capped");
  assertEquals(references.some((ref) => ref.label.includes("Full textbook passage")), false);
  const serialized = serializeWhiteboardGroundingEvent(references);
  assertEquals(serialized.includes("correct_answer"), false);
  assertEquals(serialized.includes("explanation"), false);
  assertEquals(serialized.includes("secret explanation"), false);
  assert(serialized.startsWith("data: "));
  const parsed = JSON.parse(serialized.slice("data: ".length).trim());
  assertEquals(parsed.type, "whiteboard-grounding");
  assert(parsed.references.some((ref: { kind: string }) => ref.kind === "textbook"));
  assert(parsed.references.some((ref: { kind: string }) => ref.kind === "question"));
  for (const ref of references) {
    assert(ref.label.length <= 72, "each label is bounded");
  }
});

Deno.test("whiteboard grounding deduplicates labels case-insensitively and handles empty lists", () => {
  const refs = buildWhiteboardGroundingReferences(
    [{ textbook_title: "Physics Book" }, { textbook_title: "physics book" }],
    [{ subject: "math", year: 2022, category: "objective" }, { subject: "math", year: 2022, category: "objective" }],
  );
  assertEquals(refs.length, 2);
  assertEquals(serializeWhiteboardGroundingEvent([]), "");
});
