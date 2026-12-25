import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  sessionToCloudRow,
  type CloudWhiteboardSessionRow,
  type CloudWhiteboardTurnRow,
} from "@/lib/whiteboard-cloud";
import { createSession, type WhiteboardSession } from "@/lib/whiteboard-tutor";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  user: { current: { id: "cloud-user" } as { id: string } | null },
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mocks.user.current, loading: false }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => mocks.from(table),
  },
}));

import { isWhiteboardCloudConfigured, useWhiteboardCloud } from "./useWhiteboardCloud";

const USER = "cloud-user";
const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);

interface RecordedOperation {
  table: string;
  action: "select" | "upsert";
  values?: unknown;
  options?: unknown;
  filters: Array<[string, unknown]>;
  order?: [string, unknown];
  limit?: number;
}

interface FakeDbOptions {
  sessionRows?: CloudWhiteboardSessionRow[];
  turnRows?: CloudWhiteboardTurnRow[];
  pullError?: { message: string } | null;
  upsertError?: { message: string } | null;
}

function fakeSession(id: string, updatedAt: number, title = "Forces"): WhiteboardSession {
  return {
    ...createSession({
      title,
      subject: "Physics",
      examProgram: "jupeb",
      mode: "notes",
      now: updatedAt - 1000,
    }),
    id,
    updatedAt,
    messages: [
      { id: `${id}-u`, role: "user", content: "Teach me forces", createdAt: updatedAt - 500 },
      { id: `${id}-a`, role: "assistant", content: "Force changes motion.", createdAt: updatedAt - 100 },
    ],
  };
}

function installFakeDb(options: FakeDbOptions = {}) {
  const operations: RecordedOperation[] = [];
  const db = {
    sessionRows: options.sessionRows ?? [],
    turnRows: options.turnRows ?? [],
    pullError: options.pullError ?? null,
    upsertError: options.upsertError ?? null,
  };

  mocks.from.mockImplementation((table: string) => {
    const operation: RecordedOperation = {
      table,
      action: "select",
      filters: [],
    };
    const query = {
      select() {
        operation.action = "select";
        return query;
      },
      upsert(values: unknown, upsertOptions?: unknown) {
        operation.action = "upsert";
        operation.values = values;
        operation.options = upsertOptions;
        return query;
      },
      eq(column: string, value: unknown) {
        operation.filters.push([column, value]);
        return query;
      },
      order(column: string, orderOptions?: unknown) {
        operation.order = [column, orderOptions];
        return query;
      },
      limit(count: number) {
        operation.limit = count;
        return query;
      },
      then(
        resolve: (value: { data: unknown; error: { message?: string } | null }) => unknown,
        reject?: (reason: unknown) => unknown,
      ) {
        operations.push(operation);
        const isUpsert = operation.action === "upsert";
        const result = isUpsert
          ? { data: null, error: db.upsertError }
          : {
              data: table === "whiteboard_turns" ? db.turnRows : db.sessionRows,
              error: table === "whiteboard_sessions" ? db.pullError : null,
            };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return query;
  });

  return {
    operations,
    upserts: () => operations.filter((operation) => operation.action === "upsert"),
    db,
  };
}

function renderCloud(initialSessions: WhiteboardSession[]) {
  return renderHook(() => {
    const [sessions, setSessions] = useState<WhiteboardSession[]>(initialSessions);
    const cloud = useWhiteboardCloud({
      userId: USER,
      programId: "jupeb",
      sessions,
      setSessions,
      storageReady: true,
      sharedView: false,
    });
    return { sessions, setSessions, cloud };
  });
}

async function waitForCloudReady(
  result: { current: { cloud: { status: string } } },
  status: "ready" | "unavailable" = "ready",
) {
  await waitFor(() => expect(result.current.cloud.status).toBe(status));
}

describe("useWhiteboardCloud", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", "https://cloud-test.supabase.co");
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("rejects placeholder cloud URLs", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://your-project-id.supabase.co");
    expect(isWhiteboardCloudConfigured()).toBe(false);
    vi.stubEnv("VITE_SUPABASE_URL", "https://cloud-test.supabase.co");
    expect(isWhiteboardCloudConfigured()).toBe(true);
  });

  it("pulls and merges once, then pushes only local changes after the debounce", async () => {
    const localOld = fakeSession("wb-1", NOW - 5000, "Local old");
    const localOnly = fakeSession("wb-2", NOW - 4000, "Local only");
    const remoteNew = fakeSession("wb-1", NOW - 1000, "Remote new");
    const remoteOnly = fakeSession("wb-3", NOW - 2000, "Remote only");
    const fake = installFakeDb({
      sessionRows: [sessionToCloudRow(remoteNew, USER), sessionToCloudRow(remoteOnly, USER)],
    });

    const { result } = renderCloud([localOld, localOnly]);
    await waitForCloudReady(result);

    expect(result.current.sessions.map((entry) => entry.id).sort()).toEqual([
      "wb-1",
      "wb-2",
      "wb-3",
    ]);
    expect(result.current.sessions.find((entry) => entry.id === "wb-1")?.title).toBe("Remote new");

    const pulls = fake.operations.filter(
      (operation) => operation.action === "select" && operation.table === "whiteboard_sessions",
    );
    expect(pulls).toHaveLength(1);
    expect(pulls[0].filters).toEqual([["user_id", USER]]);

    // No immediate push: the debounce fires only after the merge settles, and
    // remote-origin snapshots are already in sync so only the local-only
    // lesson is uploaded.
    expect(fake.upserts()).toHaveLength(0);
    await waitFor(() => expect(fake.upserts()).toHaveLength(1), { timeout: 2500 });
    const pushed = fake.upserts()[0];
    expect(pushed.table).toBe("whiteboard_sessions");
    expect(pushed.options).toEqual({ onConflict: "user_id,id" });
    expect(pushed.values).toHaveLength(1);
    expect(pushed.values).toEqual([
      expect.objectContaining({
        user_id: USER,
        id: "wb-2",
        title: "Local only",
      }),
    ]);
  });

  it("debounces rapid local edits into a single newest snapshot push", async () => {
    const initial = fakeSession("wb-1", NOW - 5000, "Draft one");
    const fake = installFakeDb();

    const { result } = renderCloud([initial]);
    await waitForCloudReady(result);

    const second = {
      ...initial,
      title: "Draft two",
      updatedAt: NOW - 2000,
    };
    act(() => result.current.setSessions([second]));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    const third: WhiteboardSession = {
      ...initial,
      title: "Final plan",
      updatedAt: NOW,
    };
    act(() => result.current.setSessions([third]));

    await waitFor(() => expect(fake.upserts()).toHaveLength(1), { timeout: 2500 });
    expect(fake.upserts()[0].values).toEqual([
      expect.objectContaining({
        id: "wb-1",
        title: "Final plan",
        state: expect.objectContaining({ title: "Final plan", updatedAt: NOW }),
      }),
    ]);
  });

  it("mirrors deletion as a remote tombstone and restores it on undo", async () => {
    const lesson = fakeSession("wb-1", NOW - 1000, "Circuits");
    const fake = installFakeDb({ sessionRows: [sessionToCloudRow(lesson, USER)] });

    const { result } = renderCloud([lesson]);
    await waitForCloudReady(result);

    act(() => result.current.cloud.markDeleted(lesson, NOW));
    expect(result.current.sessions).toEqual([]);
    await waitFor(() => expect(fake.upserts()).toHaveLength(1));
    const deletedValues = fake.upserts()[0].values;
    const deletedRow = (
      Array.isArray(deletedValues) ? deletedValues[0] : deletedValues
    ) as Record<string, unknown>;
    expect(deletedRow).toMatchObject({
      user_id: USER,
      id: "wb-1",
      deleted_at: new Date(NOW).toISOString(),
      state: { id: "wb-1", messages: [] },
    });
    const storedTombstones = JSON.parse(
      localStorage.getItem(`u:${USER}:whiteboard-tutor-deletions-v1:jupeb`) ?? "{}",
    ) as Record<string, number>;
    expect(storedTombstones["wb-1"]).toBe(NOW);

    act(() => result.current.cloud.restoreDeleted(lesson));
    expect(result.current.sessions).toHaveLength(1);
    expect(result.current.sessions[0]).toMatchObject({ id: "wb-1", title: "Circuits" });
    await waitFor(() => expect(fake.upserts()).toHaveLength(2));
    const restoredValues = fake.upserts()[1].values;
    const restoredRow = (
      Array.isArray(restoredValues) ? restoredValues[0] : restoredValues
    ) as Record<string, unknown>;
    expect(restoredRow).toMatchObject({
      id: "wb-1",
      deleted_at: null,
      state: expect.objectContaining({
        id: "wb-1",
        messages: expect.any(Array),
      }),
    });
    const restoredTombstones = JSON.parse(
      localStorage.getItem(`u:${USER}:whiteboard-tutor-deletions-v1:jupeb`) ?? "{}",
    ) as Record<string, number>;
    expect(restoredTombstones["wb-1"]).toBeUndefined();
  });

  it("loads the turn journal for recovery and keeps pull failures non-fatal", async () => {
    const base: WhiteboardSession = {
      ...fakeSession("wb-1", NOW - 1000, "Momentum"),
      messages: [
        { id: "u-1", role: "user", content: "Explain impulse", createdAt: NOW - 500 },
        { id: "a-1", role: "assistant", content: "", createdAt: NOW - 500 },
      ],
    };
    const turnRows: CloudWhiteboardTurnRow[] = [
      {
        id: "turn-1",
        user_id: USER,
        session_id: "wb-1",
        user_message_id: "u-1",
        assistant_message_id: "a-1",
        user_prompt: "Explain impulse",
        raw_reply: "",
        status: "failed",
        created_at: new Date(NOW - 500).toISOString(),
        updated_at: new Date(NOW - 500).toISOString(),
      },
    ];
    const fake = installFakeDb({
      sessionRows: [sessionToCloudRow(base, USER)],
      turnRows,
    });

    const { result } = renderCloud([base]);
    await waitForCloudReady(result);
    const recovery = await result.current.cloud.recoverSession(base);
    expect(recovery.needsRetry).toEqual([
      expect.objectContaining({
        turnId: "turn-1",
        assistantMessageId: "a-1",
        prompt: "Explain impulse",
      }),
    ]);
    const journalQuery = fake.operations.find(
      (operation) => operation.table === "whiteboard_turns",
    );
    expect(journalQuery).toMatchObject({
      action: "select",
      limit: 120,
      filters: [
        ["user_id", USER],
        ["session_id", "wb-1"],
      ],
    });

    const failing = installFakeDb({
      pullError: { message: "database unavailable" },
      sessionRows: [],
    });
    const failedRender = renderCloud([base]);
    await waitForCloudReady(failedRender.result, "unavailable");
    expect(failedRender.result.current.sessions).toEqual([base]);
    expect(failing.upserts()).toHaveLength(0);
    const fallback = await failedRender.result.current.cloud.recoverSession(base);
    expect(fallback.needsRetry).toHaveLength(1);
    expect(fallback.session.messages.map((message) => message.id)).toEqual(["u-1"]);
  });
});
