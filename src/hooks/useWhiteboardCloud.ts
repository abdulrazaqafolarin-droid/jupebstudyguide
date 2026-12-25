import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useUserStorage } from "@/hooks/useUserStorage";
import {
  mergeRemoteWhiteboardSessions,
  recoverWhiteboardSessionFromJournal,
  rowToCloudLocalSession,
  sessionToCloudRow,
  tornDownCloudSessionRow,
  trimCloudTombstones,
  type CloudWhiteboardSessionRow,
  type CloudWhiteboardTurnRow,
  type RecoverWhiteboardTurnsResult,
} from "@/lib/whiteboard-cloud";
import { trimSessions, type WhiteboardProgram, type WhiteboardSession } from "@/lib/whiteboard-tutor";

export type WhiteboardCloudStatus = "disabled" | "syncing" | "ready" | "unavailable";

/**
 * Durable, optional Supabase persistence for the Whiteboard Tutor.
 *
 * Local user-scoped storage stays the immediate source of truth. When cloud
 * sync is configured, this hook merges remote snapshots once per account /
 * programme, pushes changed sessions on a short debounce, mirrors deletions
 * as tombstones (with undo), and loads turn-journal rows for recovery. Every
 * network/database error is swallowed as non-fatal so a missing migration or
 * offline device never blocks teaching.
 */
export function isWhiteboardCloudConfigured(): boolean {
  try {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    if (!url || !/^https?:\/\//i.test(url)) return false;
    if (/your-project-id|example\.com|placeholder/i.test(url)) return false;
    return true;
  } catch {
    return false;
  }
}

interface UseWhiteboardCloudOptions {
  userId: string | null | undefined;
  programId: WhiteboardProgram;
  sessions: WhiteboardSession[];
  setSessions: (value: WhiteboardSession[] | ((previous: WhiteboardSession[]) => WhiteboardSession[])) => void;
  storageReady: boolean;
  sharedView: boolean;
}

export interface UseWhiteboardCloudResult {
  status: WhiteboardCloudStatus;
  markDeleted: (session: WhiteboardSession, at?: number) => void;
  restoreDeleted: (session: WhiteboardSession) => void;
  recoverSession: (session: WhiteboardSession) => Promise<RecoverWhiteboardTurnsResult>;
}

interface CloudQueryResult {
  data: unknown;
  error: { message?: string } | null;
}

interface CloudQuery extends PromiseLike<CloudQueryResult> {
  select(columns?: string): CloudQuery;
  upsert(values: unknown, options?: unknown): CloudQuery;
  eq(column: string, value: unknown): CloudQuery;
  order(column: string, options?: unknown): CloudQuery;
  limit(count: number): CloudQuery;
}

interface CloudDb {
  from(table: string): CloudQuery;
}

// New optional tables may not be present in generated Database typings yet.
const cloudDb = supabase as unknown as CloudDb;

function sameJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function useWhiteboardCloud({
  userId,
  programId,
  sessions,
  setSessions,
  storageReady,
  sharedView,
}: UseWhiteboardCloudOptions): UseWhiteboardCloudResult {
  const tombstonesKey = `whiteboard-tutor-deletions-v1:${programId}`;
  const [tombstones, setTombstones, { isReady: tombstonesReady }] = useUserStorage<Record<string, number>>(
    tombstonesKey,
    {},
  );
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const tombstonesRef = useRef(tombstones);
  tombstonesRef.current = tombstones;
  const configured = isWhiteboardCloudConfigured();
  const canSync = Boolean(userId) && storageReady && tombstonesReady && !sharedView && configured;
  const scopeKey = canSync && userId ? `${userId}:${programId}` : null;
  const [status, setStatus] = useState<WhiteboardCloudStatus>("disabled");
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const pulledKeyRef = useRef<string | null>(null);
  const syncedRef = useRef<Map<string, number>>(new Map());
  const mountedRef = useRef(true);
  const pushTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    };
  }, []);

  // Pull + merge once per signed-in user and programme. Edits made while this
  // request is in flight are preserved because the merge reads live refs.
  useEffect(() => {
    if (!scopeKey || !userId || pulledKeyRef.current === scopeKey) return;
    pulledKeyRef.current = scopeKey;
    setStatus("syncing");
    void (async () => {
      try {
        const { data, error } = await cloudDb
          .from("whiteboard_sessions")
          .select("id,title,subject,mode,state,created_at,updated_at,deleted_at")
          .eq("user_id", userId);
        if (error) {
          console.warn("[whiteboard-cloud] session pull skipped:", (error.message ?? "failed").slice(0, 200));
          if (mountedRef.current) setStatus("unavailable");
          return;
        }
        const rows = (Array.isArray(data) ? data : []) as CloudWhiteboardSessionRow[];
        const remoteSnapshots = new Map<string, ReturnType<typeof rowToCloudLocalSession>>();
        for (const row of rows) {
          const snapshot = rowToCloudLocalSession(row);
          if (snapshot) remoteSnapshots.set(snapshot.id, snapshot);
        }
        const merged = mergeRemoteWhiteboardSessions(
          sessionsRef.current,
          rows,
          tombstonesRef.current,
        );
        if (!mountedRef.current) return;
        // Snapshots that already came from the cloud are in sync; only local
        // lessons and local edits made during the pull need a push.
        for (const session of merged.sessions) {
          const remote = remoteSnapshots.get(session.id);
          if (remote && sameJson(remote, session)) {
            syncedRef.current.set(session.id, session.updatedAt);
          }
        }
        if (!sameJson(merged.sessions, sessionsRef.current)) {
          setSessions(merged.sessions);
        }
        if (!sameJson(merged.tombstones, tombstonesRef.current)) {
          setTombstones(merged.tombstones);
        }
        setStatus("ready");
        setReadyKey(scopeKey);
      } catch (error) {
        console.warn("[whiteboard-cloud] session pull threw:", String(error).slice(0, 200));
        if (mountedRef.current) setStatus("unavailable");
      }
    })();
  }, [scopeKey, setSessions, setTombstones, userId]);

  // Push changed snapshots on a short debounce after the initial merge.
  useEffect(() => {
    if (!scopeKey || !readyKey || readyKey !== scopeKey || !userId) return;
    const changed = sessions.filter(
      (session) =>
        session &&
        typeof session.id === "string" &&
        syncedRef.current.get(session.id) !== session.updatedAt &&
        !tombstonesRef.current[session.id],
    );
    if (changed.length === 0) return;
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
    pushTimerRef.current = window.setTimeout(() => {
      pushTimerRef.current = null;
      const payload = changed.map((session) => sessionToCloudRow(session, userId));
      void (async () => {
        try {
          const { error } = await cloudDb
            .from("whiteboard_sessions")
            .upsert(payload, { onConflict: "user_id,id" });
          if (error) {
            console.warn("[whiteboard-cloud] session push skipped:", (error.message ?? "failed").slice(0, 200));
            return;
          }
          for (const row of payload) {
            const current = sessionsRef.current.find((session) => session.id === row.id);
            if (current && current.updatedAt === row.state.updatedAt) {
              syncedRef.current.set(row.id, current.updatedAt);
            }
          }
        } catch (error) {
          console.warn("[whiteboard-cloud] session push threw:", String(error).slice(0, 200));
        }
      })();
    }, 700);
    return () => {
      if (pushTimerRef.current) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
    };
  }, [readyKey, scopeKey, sessions, userId]);

  const markDeleted = useCallback(
    (session: WhiteboardSession, at = Date.now()) => {
      const timestamp = Number.isFinite(at) && at > 0 ? at : Date.now();
      const nextTombstones = trimCloudTombstones({
        ...tombstonesRef.current,
        [session.id]: timestamp,
      });
      tombstonesRef.current = nextTombstones;
      setTombstones(nextTombstones);
      setSessions((previous) => previous.filter((entry) => entry.id !== session.id));
      if (canSync && userId) {
        void (async () => {
          try {
            const { error } = await cloudDb
              .from("whiteboard_sessions")
              .upsert(tornDownCloudSessionRow(session, userId, timestamp), {
                onConflict: "user_id,id",
              });
            if (error) {
              console.warn("[whiteboard-cloud] delete tombstone skipped:", (error.message ?? "failed").slice(0, 200));
            }
          } catch (error) {
            console.warn("[whiteboard-cloud] delete tombstone threw:", String(error).slice(0, 200));
          }
        })();
      }
    },
    [canSync, setSessions, setTombstones, userId],
  );

  const restoreDeleted = useCallback(
    (session: WhiteboardSession) => {
      const restored: WhiteboardSession = {
        ...session,
        updatedAt: Math.max(Date.now(), session.updatedAt + 1),
        endedAt: undefined,
      };
      const nextTombstones = { ...tombstonesRef.current };
      delete nextTombstones[session.id];
      tombstonesRef.current = nextTombstones;
      setTombstones(nextTombstones);
      setSessions((previous) =>
        trimSessions([restored, ...previous.filter((entry) => entry.id !== restored.id)]),
      );
      if (canSync && userId) {
        const row = sessionToCloudRow(restored, userId);
        void (async () => {
          try {
            const { error } = await cloudDb
              .from("whiteboard_sessions")
              .upsert(row, { onConflict: "user_id,id" });
            if (error) {
              console.warn("[whiteboard-cloud] restore push skipped:", (error.message ?? "failed").slice(0, 200));
              return;
            }
            syncedRef.current.set(restored.id, restored.updatedAt);
          } catch (error) {
            console.warn("[whiteboard-cloud] restore push threw:", String(error).slice(0, 200));
          }
        })();
      }
    },
    [canSync, setSessions, setTombstones, userId],
  );

  const recoverSession = useCallback(
    async (session: WhiteboardSession): Promise<RecoverWhiteboardTurnsResult> => {
      if (!configured || !userId) {
        return recoverWhiteboardSessionFromJournal(session, []);
      }
      let rows: CloudWhiteboardTurnRow[] = [];
      try {
        const { data, error } = await cloudDb
          .from("whiteboard_turns")
          .select("id,user_message_id,assistant_message_id,user_prompt,raw_reply,status,error_detail,created_at,updated_at")
          .eq("user_id", userId)
          .eq("session_id", session.id)
          .order("created_at", { ascending: true })
          .limit(120);
        if (error) {
          console.warn("[whiteboard-cloud] turn recovery skipped:", (error.message ?? "failed").slice(0, 200));
        } else if (Array.isArray(data)) {
          rows = data as CloudWhiteboardTurnRow[];
        }
      } catch (error) {
        console.warn("[whiteboard-cloud] turn recovery threw:", String(error).slice(0, 200));
      }
      return recoverWhiteboardSessionFromJournal(session, rows);
    },
    [configured, userId],
  );

  return { status, markDeleted, restoreDeleted, recoverSession };
}
