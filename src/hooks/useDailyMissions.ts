import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserStorage } from "@/hooks/useUserStorage";
import { todayDateString } from "@/lib/daily-mission";
import {
  createDailyMission,
  mergeDailyMissionHistory,
  type DailyMissionRecord,
} from "@/lib/daily-mission-engine";
import type { Question } from "@/types/question";
import type { DailyTask, StudySessionData } from "@/types/syllabus";

type RemoteMissionRow = {
  local_date: string;
  session_id: string | null;
  mission: DailyMissionRecord;
};

export function useDailyMissions() {
  const { user } = useAuth();
  const [missions, setMissions, storage] = useUserStorage<DailyMissionRecord[]>(
    "daily-mission-history",
    [],
  );
  const [remoteReady, setRemoteReady] = useState(false);
  const [today, setToday] = useState(() => todayDateString());
  const loadedUserRef = useRef<string | null>(null);
  const lastSyncHash = useRef("");
  const syncQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const observedUserRef = useRef<string | null>(user?.id ?? null);
  const storageReadyForUserRef = useRef(false);

  useEffect(() => {
    const currentUserId = user?.id ?? null;
    if (observedUserRef.current !== currentUserId) {
      observedUserRef.current = currentUserId;
      storageReadyForUserRef.current = false;
      loadedUserRef.current = null;
      lastSyncHash.current = "";
      setRemoteReady(false);
      return;
    }
    if (storage.isReady) storageReadyForUserRef.current = true;
  }, [user?.id, storage.isReady]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      const date = todayDateString();
      setToday((current) => current === date ? current : date);
    }, 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!storage.isReady || !storageReadyForUserRef.current) return;
    if (!user) {
      setRemoteReady(true);
      loadedUserRef.current = null;
      return;
    }
    if (loadedUserRef.current === user.id) return;

    let cancelled = false;
    setRemoteReady(false);
    supabase
      .from("daily_missions")
      .select("local_date, session_id, mission")
      .eq("user_id", user.id)
      .order("local_date", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("Daily mission restore failed:", error);
          setRemoteReady(true);
          loadedUserRef.current = user.id;
          return;
        }
        const remote = (data ?? [])
          .map((row) => {
            const typed = row as unknown as RemoteMissionRow;
            const mission = typed.mission;
            if (!mission?.localDate) return null;
            return {
              ...mission,
              // Older rows were written before session scoping existed; the
              // column is the durable identity even if the JSON predates it.
              sessionId: typed.session_id || mission.sessionId || "legacy",
            };
          })
          .filter((mission): mission is DailyMissionRecord => Boolean(mission));
        setMissions((local) => mergeDailyMissionHistory(local, remote));
        loadedUserRef.current = user.id;
        setRemoteReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [user, storage.isReady, setMissions]);

  useEffect(() => {
    if (!user || !storage.isReady || !storageReadyForUserRef.current || !remoteReady || loadedUserRef.current !== user.id || missions.length === 0) return;
    const hash = JSON.stringify(missions.map((mission) => [mission.localDate, mission.sessionId, mission.updatedAt]));
    if (hash === lastSyncHash.current) return;
    const timeout = window.setTimeout(() => {
      lastSyncHash.current = hash;
      const rows = missions.map((mission) => ({
        user_id: user.id,
        local_date: mission.localDate,
        session_id: mission.sessionId || "legacy",
        mission: mission as unknown as import("@/integrations/supabase/types").Json,
        updated_at: mission.updatedAt,
      }));
      syncQueueRef.current = syncQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          const { error } = await supabase
            .from("daily_missions")
            .upsert(rows, { onConflict: "user_id,local_date,session_id" });
          if (error) {
            // Keep the local copy and retry on the next change. A background
            // sync failure is not something the student can act on.
            console.error("Daily mission sync failed:", error);
            lastSyncHash.current = "";
          }
        });
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [user, storage.isReady, remoteReady, missions]);

  const startMission = useCallback(async (args: {
    session: StudySessionData;
    task: DailyTask;
    questions: Question[];
    weakQuestionIds?: string[];
  }): Promise<DailyMissionRecord | null> => {
    const localDate = todayDateString();
    const existingLocal = missions.find((mission) =>
      mission.localDate === localDate && mission.sessionId === args.session.id,
    );
    if (existingLocal) return existingLocal;

    // Keep difficulty and question history inside this study plan, not mixed
    // with another active plan's missions.
    const sessionHistory = missions.filter((mission) => mission.sessionId === args.session.id);
    const candidate = createDailyMission({
      ...args,
      history: sessionHistory,
      localDate,
    });
    if (!candidate) return null;

    let chosen = candidate;
    if (user) {
      const { data, error } = await supabase
        .from("daily_missions")
        .insert({
          user_id: user.id,
          local_date: localDate,
          session_id: candidate.sessionId,
          mission: candidate as unknown as import("@/integrations/supabase/types").Json,
          updated_at: candidate.updatedAt,
        })
        .select("mission, session_id")
        .single();

      if (!error && data) {
        const typed = data as unknown as RemoteMissionRow;
        chosen = {
          ...(typed.mission as unknown as DailyMissionRecord),
          sessionId: typed.session_id || candidate.sessionId,
        };
      } else if (error?.code === "23505") {
        const existing = await supabase
          .from("daily_missions")
          .select("mission, session_id")
          .eq("user_id", user.id)
          .eq("local_date", localDate)
          .eq("session_id", candidate.sessionId)
          .maybeSingle();
        if (existing.data) {
          const typed = existing.data as unknown as RemoteMissionRow;
          chosen = {
            ...(typed.mission as unknown as DailyMissionRecord),
            sessionId: typed.session_id || candidate.sessionId,
          };
        } else {
          console.error("Could not recover existing daily mission:", existing.error);
        }
      } else if (error) {
        // Keep the mission usable offline; the sync effect retries persistence.
        console.error("Daily mission creation deferred to sync:", error);
      }
    }

    setMissions((previous) => mergeDailyMissionHistory(previous, [chosen]));
    return chosen;
  }, [missions, setMissions, user]);

  const updateMission = useCallback((
    missionId: string,
    update: (mission: DailyMissionRecord) => DailyMissionRecord,
  ) => {
    setMissions((previous) => previous.map((mission) => {
      if (mission.id !== missionId) return mission;
      const next = update(mission);
      return { ...next, updatedAt: new Date().toISOString() };
    }));
  }, [setMissions]);

  return {
    missions,
    todayDate: today,
    ready: storage.isReady && remoteReady,
    startMission,
    updateMission,
  };
}
