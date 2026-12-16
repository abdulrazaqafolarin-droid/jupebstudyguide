import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readMigration = (name: string) =>
  readFileSync(resolve(process.cwd(), "supabase/migrations", name), "utf8");

const activityMigration = readMigration(
  "20261216150000_shared_year_activities.sql",
);
const questionThreadMigration = readMigration(
  "20261216160000_shared_activity_ai_question_threads.sql",
);
const manifest = readFileSync(
  resolve(process.cwd(), "android/app/src/main/AndroidManifest.xml"),
  "utf8",
);

describe("shared year-activity migration", () => {
  it("keeps shared snapshots immutable and public only through the token RPC", () => {
    expect(activityMigration).toContain("CREATE TABLE IF NOT EXISTS public.shared_year_activities");
    expect(activityMigration).toContain("replace(gen_random_uuid()::text, '-', '') ||");
    expect(activityMigration).toContain("CREATE OR REPLACE FUNCTION public.get_shared_year_activity_by_token");
    expect(activityMigration).toContain("GRANT EXECUTE ON FUNCTION public.get_shared_year_activity_by_token(text)");
    expect(activityMigration).not.toContain("FOR UPDATE");
    expect(activityMigration).not.toContain("FOR ALL\n  TO authenticated");
  });

  it("adds the messages column before the RLS helper and permits the new message type", () => {
    const columnIndex = activityMigration.indexOf("ADD COLUMN IF NOT EXISTS shared_activity_id");
    const helperIndex = activityMigration.indexOf("FUNCTION public.can_view_shared_activity");
    expect(columnIndex).toBeGreaterThan(-1);
    expect(helperIndex).toBeGreaterThan(columnIndex);
    expect(activityMigration).toContain("'shared_activity'");
  });

  it("isolates viewer AI continuations by viewer and shared question", () => {
    expect(activityMigration).toContain("CREATE TABLE IF NOT EXISTS public.shared_activity_ai_messages");
    expect(activityMigration).toContain("USING (viewer_id = auth.uid())");
    expect(activityMigration).toContain("WITH CHECK (viewer_id = auth.uid())");
    expect(questionThreadMigration).toContain("ADD COLUMN IF NOT EXISTS question_id text NOT NULL DEFAULT ''");
    expect(questionThreadMigration).toContain("(shared_activity_id, viewer_id, question_id, created_at)");
  });
});

describe("shared activity native link registration", () => {
  it("registers the HTTPS App Link and custom-scheme fallback", () => {
    expect(manifest).toContain('android:pathPrefix="/shared-activity/"');
    expect(manifest).toContain('android:host="shared-activity"');
  });
});
