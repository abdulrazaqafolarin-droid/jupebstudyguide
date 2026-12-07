import { useEffect, useMemo } from "react";
import { useLocation } from "react-router-dom";

import { useAuth } from "@/contexts/AuthContext";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import {
  COMPANION_OPEN_EVENT,
  getCompanionPage,
  getTimeOfDay,
  type CompanionContext,
} from "@/lib/companion";

/**
 * Shared companion context for every Kito surface (floating tutor, whiteboard
 * panel). Resolves once per render of the calling component; the time of day
 * is sampled on mount/open, not on a timer.
 */
export function useCompanionContext(): CompanionContext {
  const location = useLocation();
  const { programId } = useExamProgram();
  const { user } = useAuth();

  return useMemo(() => ({
    programId,
    page: getCompanionPage(location.pathname),
    pathname: location.pathname,
    displayName:
      (user?.user_metadata?.display_name as string | undefined) ||
      (user?.user_metadata?.full_name as string | undefined) ||
      user?.email?.split("@")[0] ||
      null,
    timeOfDay: getTimeOfDay(),
    // getTimeOfDay is intentionally sampled per pathname change; a stale
    // greeting across midnight is preferable to re-render churn.
  }), [location.pathname, programId, user]);
}

/**
 * Any surface can summon Kito by dispatching the companion open event
 * (menu entries, empty-state buttons). The floating tutor owns the panel and
 * listens here.
 */
export function useCompanionOpen(handler: () => void) {
  useEffect(() => {
    window.addEventListener(COMPANION_OPEN_EVENT, handler);
    return () => window.removeEventListener(COMPANION_OPEN_EVENT, handler);
  }, [handler]);
}
