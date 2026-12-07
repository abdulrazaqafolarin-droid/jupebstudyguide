import type { AppNotification, NotificationKind } from "@/hooks/useNotifications";

export interface AIEventContext {
  action: "quiz_completed" | "streak_milestone" | "weak_area" | "study_session" | "rank_change" | "inactivity";
  subject?: string;
  score?: number;
  streak?: number;
  rank?: number;
  weakTopics?: string[];
  studyMinutes?: number;
}

const DAILY_LIMIT = 3;
const STORAGE_KEY = "ai-notification-daily";

function getDailyCount(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return 0;
    const { date, count } = JSON.parse(raw);
    const today = new Date().toISOString().slice(0, 10);
    return date === today ? count : 0;
  } catch {
    console.warn("Failed to read daily notification count");
    return 0;
  }
}

function incrementDailyCount() {
  const today = new Date().toISOString().slice(0, 10);
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ date: today, count: getDailyCount() + 1 }));
}

export function canSendAINotification(): boolean {
  return getDailyCount() < DAILY_LIMIT;
}

type Copy = { kind: NotificationKind; title: string; body: string };

/**
 * Notifications are deterministic and intentionally keep scores, ranks and
 * weak-topic names out of lock-screen copy. The student can open the app for
 * the details; the alert only needs to be calm and useful.
 */
function buildCopy(context: AIEventContext): Copy {
  switch (context.action) {
    case "quiz_completed":
      return {
        kind: "info",
        title: context.subject ? `${context.subject} quiz done` : "Quiz done",
        body: "A short review now will help it stick.",
      };
    case "streak_milestone":
      return {
        kind: "streak",
        title: context.streak ? `${context.streak}-day streak` : "Your study streak",
        body: "That is real consistency. Keep it going.",
      };
    case "weak_area":
      return {
        kind: "reminder",
        title: "Worth a second look",
        body: "A short focused review will help this topic click.",
      };
    case "study_session":
      return {
        kind: "info",
        title: "Session complete",
        body: "A little progress today adds up.",
      };
    case "rank_change":
      return {
        kind: "rank",
        title: "Leaderboard update",
        body: "You moved up. Keep going.",
      };
    case "inactivity":
    default:
      return {
        kind: "reminder",
        title: "Your daily mission is ready",
        body: "A short lesson and a few questions — take it at your pace.",
      };
  }
}

export function generateAINotification(
  context: AIEventContext,
): Omit<AppNotification, "id" | "createdAt" | "read"> | null {
  if (!canSendAINotification()) return null;

  const copy = buildCopy(context);
  incrementDailyCount();

  return {
    ...copy,
    dedupe: `ai:${context.action}:${new Date().toISOString().slice(0, 10)}:${context.subject ?? "general"}`,
  };
}
