import { describe, expect, it } from "vitest";
import {
  SNAP_HISTORY_LIMIT,
  addSnapHistoryRecord,
  buildSnapPreview,
  buildSnapSolveSystemPrompt,
  buildSnapSolveUserMessage,
  createSnapRecord,
  formatSnapTimestamp,
  getSnapSubjectLabel,
  isSnapSubjectId,
  parseSnapHistory,
  updateSnapHistoryRecord,
} from "./snap-solve";

describe("snap & solve helpers", () => {
  it("validates subject ids and labels", () => {
    expect(isSnapSubjectId("physics")).toBe(true);
    expect(isSnapSubjectId("general")).toBe(true);
    expect(isSnapSubjectId("astrology")).toBe(false);
    expect(isSnapSubjectId(null)).toBe(false);
    expect(getSnapSubjectLabel("math")).toBe("Mathematics");
    expect(getSnapSubjectLabel("general")).toBe("Any subject");
  });

  it("builds a programme-specific teaching prompt with the required structure", () => {
    const jupeb = buildSnapSolveSystemPrompt("jupeb");
    expect(jupeb).toContain("JUPEB");
    expect(jupeb).toContain("What the question asks");
    expect(jupeb).toContain("If a number, unit, label or diagram is unreadable");
    expect(jupeb).toContain("Never mention model names, providers, APIs, tokens, quotas");

    const jamb = buildSnapSolveSystemPrompt("jamb");
    expect(jamb).toContain("JAMB");
    expect(jamb).toContain("Never mention model names, providers, APIs, tokens, quotas");
  });

  it("builds the user message with programme, subject and an optional note", () => {
    const message = buildSnapSolveUserMessage({
      programme: "jupeb",
      subject: "physics",
      note: "  I am stuck on step 2  ",
    });
    expect(message).toContain("Exam programme: JUPEB");
    expect(message).toContain("Subject: Physics");
    expect(message).toContain("The student added: I am stuck on step 2");
    expect(message).toContain("Please solve the attached question");

    const withoutNote = buildSnapSolveUserMessage({
      programme: "jamb",
      subject: "general",
    });
    expect(withoutNote).toContain("Exam programme: JAMB");
    expect(withoutNote).toContain("Subject: Any subject");
    expect(withoutNote).not.toContain("The student added");
  });

  it("creates readable previews without markdown or LaTeX noise", () => {
    expect(buildSnapPreview("**Final answer** $v = 2\\,\\text{m/s}$")).toBe(
      "Final answer v = 2, m/s",
    );
    const long = "a".repeat(200);
    const preview = buildSnapPreview(long, 40);
    expect(preview).toHaveLength(40);
    expect(preview.endsWith("…")).toBe(true);
  });

  it("round-trips history and discards malformed entries", () => {
    const record = createSnapRecord({
      programme: "jamb",
      subject: "chemistry",
      answer: "**Final answer** $2\\text{mol}$",
      createdAt: 1_700_000_000_000,
    });
    const parsed = parseSnapHistory([record]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      programme: "jamb",
      subject: "chemistry",
      answer: "**Final answer** $2\\text{mol}$",
      createdAt: 1_700_000_000_000,
    });
    expect(parsed[0].preview).toContain("Final answer");

    const dirty = parseSnapHistory([
      null,
      { id: "missing-fields" },
      { ...record, programme: "waec" },
      { ...record, subject: "astrology" },
      { ...record, answer: "   " },
      { ...record, createdAt: Number.NaN },
      { ...record, id: "ok" },
    ]);
    expect(dirty.map((item) => item.id)).toEqual(["ok"]);
  });

  it("keeps history newest-first, de-duplicated and capped", () => {
    let history = [] as ReturnType<typeof parseSnapHistory>;
    for (let i = 0; i < 30; i += 1) {
      history = addSnapHistoryRecord(
        history,
        createSnapRecord({
          programme: "jupeb",
          subject: "math",
          answer: `answer ${i}`,
          createdAt: i,
        }),
      );
    }
    expect(history).toHaveLength(SNAP_HISTORY_LIMIT);
    expect(history[0].answer).toBe("answer 29");
    expect(history[SNAP_HISTORY_LIMIT - 1].answer).toBe("answer 10");

    const duplicate = history[0];
    const unchanged = addSnapHistoryRecord(history, duplicate);
    expect(unchanged).toHaveLength(SNAP_HISTORY_LIMIT);
    expect(unchanged.filter((item) => item.id === duplicate.id)).toHaveLength(1);
  });

  it("ignores empty answers", () => {
    const history = parseSnapHistory([]);
    const next = addSnapHistoryRecord(history, {
      id: "empty",
      programme: "jupeb",
      subject: "general",
      preview: "",
      answer: "   ",
      createdAt: 1,
    });
    expect(next).toBe(history);
  });

  it("replaces a saved answer after a follow-up", () => {
    const record = createSnapRecord({
      programme: "jupeb",
      subject: "math",
      answer: "First answer",
      createdAt: 1,
    });
    const updated = updateSnapHistoryRecord([record], record.id, "First answer\n\n**Follow-up:** why?\n\nBecause.");
    expect(updated[0].answer).toContain("Because.");
    expect(updated[0].preview).toContain("Follow-up");
    expect(updateSnapHistoryRecord(updated, record.id, "   ")).toBe(updated);
  });

  it("formats relative timestamps", () => {
    const now = 1_700_000_000_000;
    expect(formatSnapTimestamp(now - 30_000, now)).toBe("Just now");
    expect(formatSnapTimestamp(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(formatSnapTimestamp(now - 3 * 3_600_000, now)).toBe("3 hr ago");
    expect(formatSnapTimestamp(now - 26 * 3_600_000, now)).toBe("Yesterday");
    expect(formatSnapTimestamp(now - 3 * 24 * 3_600_000, now)).toBe("3 days ago");
  });
});
