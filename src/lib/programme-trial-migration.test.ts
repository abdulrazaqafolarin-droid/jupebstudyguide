import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261216120000_programme_first_entry_trials.sql",
  ),
  "utf8",
);

describe("programme first-entry trial migration", () => {
  it("allocates a trial per programme without requiring an empty workspace history", () => {
    expect(migration).toContain(
      "INSERT INTO public.exam_program_entitlements",
    );
    expect(migration).toContain(
      "ON CONFLICT (user_id, exam_program_id) DO NOTHING",
    );
    expect(migration).not.toContain("v_previous_program IS NULL");
    expect(migration).not.toContain("Only the first programme choice");
  });

  it("starts each new programme trial for exactly one day and protects admins", () => {
    expect(migration).toContain("pg_catalog.now() + interval '1 day'");
    expect(migration).toContain("IF NOT COALESCE(v_is_admin, false) THEN");
  });
});
