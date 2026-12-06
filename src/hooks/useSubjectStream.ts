import { useCallback, useState } from "react";
import type { SubjectStreamFilterValue } from "@/lib/subject-streams";

const STORAGE_KEY = "rutex.jamb.subject-stream";
const DEFAULT_STREAM: SubjectStreamFilterValue = "science";

const VALID_VALUES = new Set<SubjectStreamFilterValue>([
  "all",
  "science",
  "arts",
  "commercial",
]);

function readStoredValue(): SubjectStreamFilterValue {
  if (typeof window === "undefined") return DEFAULT_STREAM;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored && VALID_VALUES.has(stored as SubjectStreamFilterValue)
      ? (stored as SubjectStreamFilterValue)
      : DEFAULT_STREAM;
  } catch {
    // localStorage can be unavailable in private mode or an embedded WebView.
    return DEFAULT_STREAM;
  }
}

/**
 * Remembers the student's last stream choice across visits. A first visit
 * opens on Science so the subject wall is already focused; the other streams
 * and the full catalogue are always one tap away.
 */
export function useSubjectStream() {
  const [stream, setStreamState] =
    useState<SubjectStreamFilterValue>(readStoredValue);

  const setStream = useCallback((next: SubjectStreamFilterValue) => {
    setStreamState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Preference persistence is best-effort only.
    }
  }, []);

  return { stream, setStream };
}
