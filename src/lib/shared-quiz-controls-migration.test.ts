import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("shared quiz controls migration", () => {
  it("adds the control columns, push trigger and owner activity index", () => {
    const sql = readFileSync(
      resolve("supabase/migrations/20261218090000_shared_quiz_controls.sql"),
      "utf8",
    );

    expect(sql).toMatch(/ALTER TABLE public\.shared_quizzes/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS closed_at/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS archived_at/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS updated_at/i);
    expect(sql).toMatch(/ALTER TABLE public\.shared_quiz_attempts/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS owner_notified_at/i);
    expect(sql).toMatch(/CREATE TRIGGER dispatch_shared_quiz_push/i);
    expect(sql).toMatch(/shared_quizzes_owner_updated_idx/i);
    expect(sql).toMatch(/net\.http_post/i);
  });
});
