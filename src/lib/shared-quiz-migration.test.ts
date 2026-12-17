import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readMigration = (name: string) =>
  readFileSync(resolve(process.cwd(), "supabase/migrations", name), "utf8");

const migration = readMigration("20261217120000_shared_cbt_practices.sql");
const manifest = readFileSync(
  resolve(process.cwd(), "android/app/src/main/AndroidManifest.xml"),
  "utf8",
);

describe("shared CBT / quiz practice migration", () => {
  it("keeps answer-key snapshots locked away from direct client access", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.shared_quizzes");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.shared_quiz_attempts");
    expect(migration).toContain("ALTER TABLE public.shared_quizzes ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("ALTER TABLE public.shared_quiz_attempts ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("REVOKE ALL ON TABLE public.shared_quizzes FROM PUBLIC, anon, authenticated");
    expect(migration).toContain("REVOKE ALL ON TABLE public.shared_quiz_attempts FROM PUBLIC, anon, authenticated");
    expect(migration).toContain("GRANT ALL ON TABLE public.shared_quizzes TO service_role");
    expect(migration).toContain("GRANT ALL ON TABLE public.shared_quiz_attempts TO service_role");
    expect(migration).not.toContain("CREATE POLICY");
  });

  it("allows one server-graded attempt per attendee", () => {
    expect(migration).toContain("UNIQUE (quiz_id, attendee_id)");
    expect(migration).toContain("status IN ('in_progress', 'submitted', 'expired')");
  });

  it("extends chat messages with shared quiz cards", () => {
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS shared_quiz_id uuid");
    expect(migration).toContain("'shared_activity', 'shared_quiz'");
  });

  it("registers native app links for shared quizzes", () => {
    expect(manifest).toContain('android:pathPrefix="/shared-quiz/"');
    expect(manifest).toContain('android:host="shared-quiz"');
  });
});
