import { describe, expect, it } from "vitest";
import { createSession, type WhiteboardSession } from "./whiteboard-tutor";
import {
  mergeRemoteWhiteboardSessions,
  recoverWhiteboardSessionFromJournal,
  rowToCloudLocalSession,
  sessionToCloudRow,
  tornDownCloudSessionRow,
  trimCloudTombstones,
  type CloudWhiteboardTurnRow,
} from "./whiteboard-cloud";

const USER = "user-cloud";
const NOW = 1_800_000_000_000;
const COMPLETE_REPLY =
  '<board>{"title":"Forces","steps":[{"kind":"concept","label":"Idea","body":"Force changes motion."},{"kind":"answer","label":"Answer","body":"Net force is 6 N."}]}</board>' +
  "<lesson>Add the forces in the same direction, then use F = ma.</lesson>";

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function session(id: string, updatedAt: number, title = "Forces"): WhiteboardSession {
  return {
    ...createSession({ title, subject: "Physics", examProgram: "jupeb", mode: "notes", now: updatedAt - 1000 }),
    id,
    updatedAt,
    messages: [
      { id: `${id}-u`, role: "user", content: "Teach me forces", createdAt: updatedAt - 500 },
      { id: `${id}-a`, role: "assistant", content: "Force changes motion.", createdAt: updatedAt - 100 },
    ],
  };
}

function turnRow(overrides: Partial<CloudWhiteboardTurnRow>): CloudWhiteboardTurnRow {
  return {
    id: "turn-1",
    user_id: USER,
    session_id: "wb-1",
    user_message_id: "u-1",
    assistant_message_id: "a-1",
    user_prompt: "What is force?",
    raw_reply: "",
    status: "pending",
    created_at: iso(NOW - 1000),
    updated_at: iso(NOW - 1000),
    ...overrides,
  };
}

describe("whiteboard cloud snapshots and merge", () => {
  it("round-trips a full session snapshot and rejects metadata-only rows", () => {
    const local = session("wb-1", NOW - 10_000);
    const row = sessionToCloudRow(local, USER);
    expect(row.user_id).toBe(USER);
    expect(row.deleted_at).toBeNull();
    const restored = rowToCloudLocalSession(row);
    expect(restored?.id).toBe("wb-1");
    expect(restored?.title).toBe("Forces");
    expect(restored?.messages.map((message) => message.content)).toEqual([
      "Teach me forces",
      "Force changes motion.",
    ]);

    // The server creates a minimal pending row with an empty state object.
    expect(
      rowToCloudLocalSession({ id: "wb-ghost", title: "Ghost", state: {}, updated_at: iso(NOW) }),
    ).toBeNull();
    expect(
      rowToCloudLocalSession({ id: "wb-ghost", state: { id: "wb-other", messages: [] } }),
    ).toBeNull();
    expect(rowToCloudLocalSession({ id: "wb-ghost", state: "{not json" })).toBeNull();
    expect(rowToCloudLocalSession(tornDownCloudSessionRow(local, USER, NOW))).toBeNull();
  });

  it("merges the newest valid snapshot per id and keeps local-only lessons", () => {
    const localOlder = session("wb-1", NOW - 5_000, "Local old");
    const localOnly = session("wb-2", NOW - 4_000, "Local only");
    const remoteNewer = session("wb-1", NOW - 1_000, "Remote newer");
    const remoteOnly = session("wb-3", NOW - 2_000, "Remote only");
    const ghost = session("wb-4", NOW - 1_000, "Ghost");

    const result = mergeRemoteWhiteboardSessions(
      [localOlder, localOnly],
      [
        sessionToCloudRow(remoteNewer, USER),
        sessionToCloudRow(remoteOnly, USER),
        { id: ghost.id, title: "Ghost", state: {}, updated_at: iso(NOW) },
      ],
    );

    expect(result.sessions.map((entry) => entry.id).sort()).toEqual(["wb-1", "wb-2", "wb-3"]);
    expect(result.sessions.find((entry) => entry.id === "wb-1")?.title).toBe("Remote newer");
    expect(result.sessions.find((entry) => entry.id === "wb-2")?.title).toBe("Local only");
    expect(result.sessions.find((entry) => entry.id === "wb-3")?.title).toBe("Remote only");
  });

  it("suppresses snapshots at or before a tombstone and suppresses deleted rows", () => {
    const stale = session("wb-1", NOW - 5_000);
    const deletedAt = NOW - 3_000;
    const staleSuppressed = mergeRemoteWhiteboardSessions(
      [stale],
      [sessionToCloudRow(stale, USER)],
      { "wb-1": deletedAt },
    );
    expect(staleSuppressed.sessions).toEqual([]);
    expect(staleSuppressed.tombstones["wb-1"]).toBe(deletedAt);

    const active = session("wb-2", NOW - 2_000);
    const fromDeletedRow = mergeRemoteWhiteboardSessions(
      [],
      [
        sessionToCloudRow(active, USER),
        tornDownCloudSessionRow(active, USER, NOW - 1_000),
      ],
    );
    expect(fromDeletedRow.sessions).toEqual([]);
    expect(fromDeletedRow.tombstones["wb-2"]).toBe(NOW - 1_000);
  });

  it("resurrects a lesson only when a newer local edit exists after deletion", () => {
    const localNewer = session("wb-1", NOW);

    const localResurrect = mergeRemoteWhiteboardSessions(
      [localNewer],
      [tornDownCloudSessionRow(localNewer, USER, NOW - 1_000)],
      {},
    );
    expect(localResurrect.sessions.map((entry) => entry.id)).toEqual(["wb-1"]);
    expect(localResurrect.tombstones["wb-1"]).toBeUndefined();

    const remoteNewer = session("wb-1", NOW);
    const remoteResurrect = mergeRemoteWhiteboardSessions(
      [],
      [
        tornDownCloudSessionRow(remoteNewer, USER, NOW - 1_000),
        sessionToCloudRow(remoteNewer, USER),
      ],
      {},
    );
    expect(remoteResurrect.sessions.map((entry) => entry.id)).toEqual(["wb-1"]);
    expect(remoteResurrect.tombstones["wb-1"]).toBeUndefined();
  });

  it("caps tombstones and keeps the newest deletion timestamps", () => {
    const raw: Record<string, number> = {};
    for (let index = 1; index <= 105; index += 1) raw[`wb-${index}`] = index;
    raw.bad = Number.NaN;
    raw[""] = 999;
    const trimmed = trimCloudTombstones(raw);
    expect(Object.keys(trimmed)).toHaveLength(100);
    expect(trimmed["wb-105"]).toBe(105);
    expect(trimmed["wb-6"]).toBe(6);
    expect(trimmed["wb-5"]).toBeUndefined();
    expect(trimmed.bad).toBeUndefined();
  });
});

describe("whiteboard journal recovery", () => {
  it("restores a complete reply whose local assistant placeholder is empty", () => {
    const base: WhiteboardSession = {
      ...createSession({ title: "Forces", examProgram: "jupeb", mode: "notes", now: NOW - 2000 }),
      id: "wb-1",
      updatedAt: NOW - 500,
      messages: [
        { id: "u-1", role: "user", content: "What is force?", createdAt: NOW - 1000 },
        { id: "a-1", role: "assistant", content: "", createdAt: NOW - 1000 },
      ],
    };
    const result = recoverWhiteboardSessionFromJournal(
      base,
      [
        turnRow({
          status: "complete",
          raw_reply: COMPLETE_REPLY,
          updated_at: iso(NOW - 200),
        }),
      ],
      { now: NOW },
    );
    expect(result.recoveredTurnIds).toEqual(["turn-1"]);
    expect(result.needsRetry).toEqual([]);
    expect(result.changed).toBe(true);
    const assistant = result.session.messages.find((message) => message.id === "a-1");
    expect(assistant?.content).toContain("Add the forces");
    expect(assistant?.content).not.toContain("<board>");
    expect(result.session.board?.title).toBe("Forces");
  });

  it("surfaces a recent pending turn and appends its missing prompt once", () => {
    const base: WhiteboardSession = {
      ...createSession({ title: "Forces", examProgram: "jupeb", mode: "notes", now: NOW - 2000 }),
      id: "wb-1",
      updatedAt: NOW - 500,
    };
    const result = recoverWhiteboardSessionFromJournal(
      base,
      [turnRow({ status: "pending", user_prompt: "Why does friction oppose motion?" })],
      { now: NOW },
    );
    expect(result.needsRetry).toHaveLength(1);
    expect(result.needsRetry[0]).toMatchObject({
      turnId: "turn-1",
      assistantMessageId: "a-1",
      prompt: "Why does friction oppose motion?",
      status: "pending",
    });
    expect(result.changed).toBe(true);
    expect(result.session.messages).toHaveLength(1);
    expect(result.session.messages[0]).toMatchObject({
      id: "u-1",
      role: "user",
      content: "Why does friction oppose motion?",
    });
  });

  it("does not resurrect stale failed rows after a later turn", () => {
    const base: WhiteboardSession = {
      ...session("wb-1", NOW - 500),
      messages: [
        { id: "u-1", role: "user", content: "First question", createdAt: NOW - 60_000 },
        { id: "a-1", role: "assistant", content: "First answer", createdAt: NOW - 55_000 },
        { id: "u-2", role: "user", content: "Later question", createdAt: NOW - 30_000 },
        { id: "a-2", role: "assistant", content: "Later answer", createdAt: NOW - 25_000 },
      ],
    };
    // The later turn's journal write may have failed entirely; this stale
    // failed row is still the newest journal row and must not resurface.
    const result = recoverWhiteboardSessionFromJournal(
      base,
      [
        turnRow({
          id: "turn-old",
          user_message_id: "u-1",
          assistant_message_id: "a-1",
          status: "failed",
          raw_reply: "",
          created_at: iso(NOW - 60_000),
          updated_at: iso(NOW - 55_000),
        }),
      ],
      { now: NOW },
    );
    expect(result.needsRetry).toEqual([]);
    expect(result.changed).toBe(false);
    expect(result.session.messages.map((message) => message.id)).toEqual([
      "u-1",
      "a-1",
      "u-2",
      "a-2",
    ]);
  });

  it("ignores old failed rows and cleans stale empty placeholders without retrying", () => {
    const oldFailed = recoverWhiteboardSessionFromJournal(
      {
        ...createSession({ title: "Forces", examProgram: "jupeb", mode: "notes", now: NOW - 2000 }),
        id: "wb-1",
        updatedAt: NOW - 500,
      },
      [
        turnRow({
          status: "failed",
          raw_reply: "",
          created_at: iso(NOW - 3_600_000),
          updated_at: iso(NOW - 3_600_000),
        }),
      ],
      { now: NOW },
    );
    expect(oldFailed.needsRetry).toEqual([]);
    expect(oldFailed.changed).toBe(false);

    const base: WhiteboardSession = {
      ...session("wb-1", NOW - 500),
      messages: [
        { id: "u-old", role: "user", content: "Old", createdAt: NOW - 5000 },
        { id: "a-old", role: "assistant", content: "", createdAt: NOW - 5000 },
        { id: "u-new", role: "user", content: "New", createdAt: NOW - 1000 },
        { id: "a-new", role: "assistant", content: "New answer", createdAt: NOW - 500 },
      ],
    };
    const result = recoverWhiteboardSessionFromJournal(base, [], { now: NOW });
    expect(result.needsRetry).toEqual([]);
    expect(result.session.messages.map((message) => message.id)).toEqual([
      "u-old",
      "u-new",
      "a-new",
    ]);
    expect(result.changed).toBe(true);
  });

  it("turns the latest local empty placeholder into one retry target", () => {
    const base: WhiteboardSession = {
      ...session("wb-1", NOW - 500),
      messages: [
        { id: "u-1", role: "user", content: "What is force?", createdAt: NOW - 1000 },
        { id: "a-1", role: "assistant", content: "", createdAt: NOW - 1000 },
      ],
    };
    const result = recoverWhiteboardSessionFromJournal(base, [], { now: NOW });
    expect(result.needsRetry).toHaveLength(1);
    expect(result.needsRetry[0]).toMatchObject({
      userMessageId: "u-1",
      assistantMessageId: "a-1",
      prompt: "What is force?",
      status: "pending",
    });
    expect(result.session.messages.map((message) => message.id)).toEqual(["u-1"]);
    expect(result.changed).toBe(true);
  });

  it("skips incomplete, empty or malformed journal replies", () => {
    const base: WhiteboardSession = {
      ...createSession({ title: "Forces", examProgram: "jupeb", mode: "notes", now: NOW - 2000 }),
      id: "wb-1",
      updatedAt: NOW - 500,
    };
    const result = recoverWhiteboardSessionFromJournal(
      base,
      [
        turnRow({ id: "t1", status: "complete", raw_reply: '<board>{"title":"Half' }),
        turnRow({
          id: "t2",
          assistant_message_id: "a-2",
          status: "complete",
          raw_reply: "",
          created_at: iso(NOW - 900),
          updated_at: iso(NOW - 900),
        }),
      ],
      { now: NOW },
    );
    expect(result.recoveredTurnIds).toEqual([]);
    expect(result.changed).toBe(false);
  });
});
