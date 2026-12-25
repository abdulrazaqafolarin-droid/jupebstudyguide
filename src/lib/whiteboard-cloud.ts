import {
  extractCompleteLessonText,
  isWhiteboardReplyComplete,
  normalizeSession,
  resolveBoardTurn,
  trimSessions,
  type WhiteboardMessage,
  type WhiteboardSession,
} from "@/lib/whiteboard-tutor";
import { buildBoardTranscript, spokenTranscriptFromLesson } from "@/lib/lesson-narration";
import { countBoardVisuals } from "@/lib/board-tools";

/**
 * Pure helpers for durable Whiteboard Tutor cloud persistence.
 *
 * The cloud tables are user-owned and optional: every parser here accepts
 * loosely-typed rows and returns safe results, so a missing table, network
 * failure or old local lesson can never break the tutor.
 */

export interface CloudWhiteboardSessionRow {
  id?: unknown;
  user_id?: unknown;
  title?: unknown;
  subject?: unknown;
  mode?: unknown;
  state?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
  deleted_at?: unknown;
}

export interface CloudWhiteboardTurnRow {
  id?: unknown;
  user_id?: unknown;
  session_id?: unknown;
  user_message_id?: unknown;
  assistant_message_id?: unknown;
  user_prompt?: unknown;
  raw_reply?: unknown;
  status?: unknown;
  error_detail?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
}

export interface WhiteboardCloudSessionRow {
  user_id: string;
  id: string;
  title: string;
  subject: string | null;
  mode: "live" | "notes";
  state: WhiteboardSession;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface MergeWhiteboardCloudResult {
  sessions: WhiteboardSession[];
  tombstones: Record<string, number>;
}

export interface WhiteboardTurnRetryInfo {
  turnId: string;
  userMessageId: string;
  assistantMessageId: string;
  prompt: string;
  status: string;
}

export interface RecoverWhiteboardTurnsResult {
  session: WhiteboardSession;
  recoveredTurnIds: string[];
  needsRetry: WhiteboardTurnRetryInfo[];
  changed: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function cloudMillis(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isoFromMillis(value: number): string {
  return new Date(Number.isFinite(value) && value > 0 ? value : Date.now()).toISOString();
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function parseSessionState(raw: unknown): unknown {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

/**
 * Convert a cloud row into a full local session only when its state snapshot
 * is genuinely present. A minimal server-created pending row has no snapshot
 * and therefore never replaces a device's local lesson with empty state.
 */
export function rowToCloudLocalSession(row: CloudWhiteboardSessionRow): WhiteboardSession | null {
  if (!row || typeof row.id !== "string" || !row.id.trim()) return null;
  if (row.deleted_at) return null;
  const parsed = parseSessionState(row.state);
  if (!isRecord(parsed)) return null;
  if (typeof parsed.id !== "string" || parsed.id !== row.id) return null;
  if (!Array.isArray(parsed.messages)) return null;
  const state = parsed as unknown as WhiteboardSession;
  const fallbackNow = Date.now();
  const createdAt =
    typeof state.createdAt === "number" && Number.isFinite(state.createdAt)
      ? state.createdAt
      : cloudMillis(row.created_at) || fallbackNow;
  const stateUpdated =
    typeof state.updatedAt === "number" && Number.isFinite(state.updatedAt)
      ? state.updatedAt
      : 0;
  const updatedAt = Math.max(
    stateUpdated,
    cloudMillis(row.updated_at),
    createdAt,
  );
  const mode =
    row.mode === "live" || row.mode === "notes"
      ? row.mode
      : state.mode === "live"
        ? "live"
        : "notes";
  const title = cleanText(row.title, 120) || cleanText(state.title, 120) || "Whiteboard lesson";
  const subject =
    typeof row.subject === "string" && row.subject.trim()
      ? row.subject.trim().slice(0, 80)
      : typeof state.subject === "string" && state.subject.trim()
        ? state.subject.trim().slice(0, 80)
        : null;
  try {
    return normalizeSession({
      ...state,
      id: row.id,
      title,
      subject,
      mode,
      createdAt,
      updatedAt,
      messages: Array.isArray(state.messages) ? state.messages : [],
    });
  } catch {
    return null;
  }
}

export function sessionToCloudRow(
  session: WhiteboardSession,
  userId: string,
): WhiteboardCloudSessionRow {
  const normalized = normalizeSession(session);
  const updatedAt =
    normalized.updatedAt && Number.isFinite(normalized.updatedAt)
      ? normalized.updatedAt
      : Date.now();
  return {
    user_id: userId,
    id: normalized.id,
    title: cleanText(normalized.title, 120) || "Whiteboard lesson",
    subject: normalized.subject ? normalized.subject.slice(0, 80) : null,
    mode: normalized.mode === "live" ? "live" : "notes",
    state: normalized,
    created_at: isoFromMillis(normalized.createdAt || updatedAt),
    updated_at: isoFromMillis(updatedAt),
    deleted_at: null,
  };
}

export function tornDownCloudSessionRow(
  session: Pick<WhiteboardSession, "id" | "title" | "subject" | "mode">,
  userId: string,
  deletedAt: number,
): WhiteboardCloudSessionRow {
  return {
    user_id: userId,
    id: session.id,
    title: cleanText(session.title, 120) || "Deleted lesson",
    subject: session.subject ? session.subject.slice(0, 80) : null,
    mode: session.mode === "live" ? "live" : "notes",
    state: { id: session.id, messages: [] } as unknown as WhiteboardSession,
    created_at: isoFromMillis(deletedAt),
    updated_at: isoFromMillis(deletedAt),
    deleted_at: isoFromMillis(deletedAt),
  };
}

function cleanTombstones(input: Record<string, number> | undefined): Record<string, number> {
  const output: Record<string, number> = {};
  if (!input) return output;
  for (const [id, timestamp] of Object.entries(input)) {
    if (!id || typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) {
      continue;
    }
    output[id] = timestamp;
  }
  return output;
}

export function trimCloudTombstones(input: Record<string, number>, limit = 100): Record<string, number> {
  return Object.fromEntries(
    Object.entries(input)
      .filter(([id, time]) => Boolean(id) && typeof time === "number" && Number.isFinite(time) && time > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit),
  );
}

/**
 * Merge remote session rows with local lessons and deletion tombstones.
 * Newest `updatedAt` wins per session id; a deletion tombstone suppresses any
 * stale remote or local copy at or before its timestamp. Local-only sessions
 * survive, and remote rows without a valid snapshot are ignored.
 */
export function mergeRemoteWhiteboardSessions(
  localSessions: readonly WhiteboardSession[],
  remoteRows: readonly CloudWhiteboardSessionRow[],
  localTombstones: Record<string, number> = {},
): MergeWhiteboardCloudResult {
  const tombstones = cleanTombstones(localTombstones);
  const rows = Array.isArray(remoteRows) ? remoteRows : [];
  const byId = new Map<string, WhiteboardSession>();
  for (const session of localSessions ?? []) {
    if (session && typeof session.id === "string") byId.set(session.id, session);
  }

  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    const deletedAt = cloudMillis(row.deleted_at);
    if (deletedAt > 0) {
      tombstones[row.id] = Math.max(tombstones[row.id] ?? 0, deletedAt);
    }
  }

  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    if (row.deleted_at) continue;
    const remote = rowToCloudLocalSession(row);
    if (!remote) continue;
    const tombstone = tombstones[remote.id] ?? 0;
    if (tombstone >= remote.updatedAt) continue;
    const local = byId.get(remote.id);
    if (!local || remote.updatedAt > local.updatedAt) {
      byId.set(remote.id, remote);
    }
    if (tombstone > 0 && remote.updatedAt > tombstone) {
      delete tombstones[remote.id];
    }
  }

  for (const [id, session] of byId) {
    const tombstone = tombstones[id] ?? 0;
    if (tombstone >= session.updatedAt) {
      byId.delete(id);
    } else if (tombstone > 0) {
      // A local edit newer than a deletion resurrects the lesson.
      delete tombstones[id];
    }
  }

  return {
    sessions: trimSessions([...byId.values()]),
    tombstones: trimCloudTombstones(tombstones),
  };
}

function sameBoard(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return a === b;
  }
}

function cleanId(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 96) : "";
}

function applyRecoveredTurn(
  session: WhiteboardSession,
  row: CloudWhiteboardTurnRow,
  raw: string,
): WhiteboardSession {
  const now = Date.now();
  const base = normalizeSession(session);
  const userId = cleanId(row.user_message_id);
  const assistantId = cleanId(row.assistant_message_id);
  const prompt = typeof row.user_prompt === "string" ? row.user_prompt : "";
  const rowTime = Math.max(cloudMillis(row.updated_at), cloudMillis(row.created_at)) || now;
  const messages = [...base.messages];
  const assistantIndex = messages.findIndex((message) => message.id === assistantId);
  const existingAssistant = assistantIndex >= 0 ? messages[assistantIndex] : null;
  if (existingAssistant && existingAssistant.content.trim()) return base;

  let userIndex = messages.findIndex((message) => message.id === userId);
  if (userIndex < 0 && prompt) {
    userIndex = messages.length;
    messages.push({
      id: userId || `msg-recovered-user-${rowTime}`,
      role: "user",
      content: prompt,
      createdAt: rowTime,
    });
  }
  const historyBeforeUser = messages.slice(0, Math.max(0, userIndex));
  const previousBoard = base.board;
  const previousStepCount = previousBoard?.steps.length ?? 0;
  const titleHint = base.subject ? `${base.subject} lesson` : "Whiteboard lesson";
  const resolved = resolveBoardTurn(raw, titleHint, previousBoard);
  const board = resolved.board;
  const visible = extractCompleteLessonText(raw).trim();
  const boardChanged = Boolean(board && !sameBoard(board, previousBoard));
  const preserved = Boolean(board && previousBoard && resolved.preservedSteps);
  const nextStepCount = board?.steps.length ?? 0;
  const addedSteps = preserved
    ? Math.max(0, nextStepCount - previousStepCount)
    : boardChanged
      ? nextStepCount
      : 0;
  const liveSpokenBoard = base.mode === "live" && Boolean(board) && !(Boolean(previousBoard) && addedSteps === 0);
  const liveKeptBoard = base.mode === "live" && Boolean(board) && Boolean(previousBoard) && addedSteps === 0;
  const liveStart = preserved ? previousStepCount : 0;
  const liveTranscript = liveSpokenBoard && board
    ? buildBoardTranscript(board.steps, liveStart, board.steps.length)
    : "";
  const liveAnswer = liveKeptBoard && visible ? spokenTranscriptFromLesson(visible) : "";
  const content = liveSpokenBoard
    ? liveTranscript || visible
    : liveKeptBoard
      ? liveAnswer || visible
      : visible;
  const spoken = Boolean(content) && (Boolean(liveTranscript) || Boolean(liveKeptBoard && liveAnswer));
  const stepLabels = liveTranscript && board
    ? board.steps
        .slice(liveStart)
        .map((step, index) => step.label?.trim() || `Step ${liveStart + index + 1}`)
    : [];
  const assistant: WhiteboardMessage = {
    id: assistantId || `msg-recovered-assistant-${rowTime}`,
    role: "assistant",
    content,
    createdAt: rowTime,
    ...(spoken
      ? {
          spokenTranscript: true as const,
          ...(liveTranscript && board
            ? {
                narrationStartStep: liveStart,
                ...(stepLabels.length ? { narrationStepLabels: stepLabels } : {}),
              }
            : {}),
        }
      : {}),
  };
  if (assistantIndex >= 0) messages[assistantIndex] = assistant;
  else messages.push(assistant);

  const visualCounts = boardChanged && board
    ? countBoardVisuals(preserved ? { ...board, steps: board.steps.slice(previousStepCount) } : board)
    : {};
  const preservedQuestions = boardChanged && preserved
    ? new Map((board?.questions ?? []).map((question) => [question.id, question]))
    : null;
  const keepEntry = <T,>(record: Record<string, T> | undefined): Record<string, T> => {
    if (!preservedQuestions || !record) return {};
    return Object.fromEntries(
      Object.entries(record).filter(([id]) => preservedQuestions.has(id)),
    );
  };

  return normalizeSession({
    ...base,
    board: board ?? base.board,
    title: previousBoard ? base.title : board?.title ?? base.title,
    ink: boardChanged && !preserved ? {} : base.ink,
    answers: boardChanged && !preserved ? {} : preservedQuestions ? keepEntry(base.answers) : base.answers,
    answerText: boardChanged && !preserved ? {} : preservedQuestions ? keepEntry(base.answerText) : base.answerText,
    checkpointState:
      boardChanged && !preserved
        ? {}
        : preservedQuestions
          ? keepEntry(base.checkpointState)
          : base.checkpointState,
    boardVersion:
      boardChanged && !preserved ? (base.boardVersion ?? 0) + 1 : base.boardVersion,
    stats: {
      ...base.stats,
      startedAt: base.stats?.startedAt ?? base.createdAt,
      lastActiveAt: now,
      turns: (base.stats?.turns ?? 0) + 1,
      ...(boardChanged
        ? {
            diagrams: (base.stats?.diagrams ?? 0) + (visualCounts.diagram ?? 0),
            graphPlots: (base.stats?.graphPlots ?? 0) + (visualCounts.graph ?? 0),
            geometryFigures: (base.stats?.geometryFigures ?? 0) + (visualCounts.geometry3d ?? 0),
            tables: (base.stats?.tables ?? 0) + (visualCounts.table ?? 0),
            chemistryEquations: (base.stats?.chemistryEquations ?? 0) + (visualCounts.chemistry ?? 0),
            simulations:
              (base.stats?.simulations ?? 0) +
              (visualCounts.interactive ?? 0) +
              (visualCounts.embed ?? 0),
            annotations: (base.stats?.annotations ?? 0) + (visualCounts.annotations ?? 0),
          }
        : {}),
    },
    messages,
    updatedAt: now,
    endedAt: undefined,
  });
}

/**
 * Repair a saved lesson from the server turn journal:
 * - restore complete replies whose local assistant message is missing/empty;
 * - surface pending/failed/interrupted turns so the page can offer Retry;
 * - drop empty assistant placeholders that can never display.
 * Reads/writes only plain session data; network loading happens in the hook.
 */
export function recoverWhiteboardSessionFromJournal(
  session: WhiteboardSession,
  turnRows: readonly CloudWhiteboardTurnRow[],
  options: { now?: number } = {},
): RecoverWhiteboardTurnsResult {
  const now = options.now ?? Date.now();
  const base = normalizeSession(session);
  const rows = (Array.isArray(turnRows) ? turnRows : [])
    .filter((row): row is CloudWhiteboardTurnRow => Boolean(row) && typeof row === "object")
    .filter((row) => !row.session_id || row.session_id === base.id)
    .slice()
    .sort((a, b) => {
      const at = Math.max(cloudMillis(a.created_at), cloudMillis(a.updated_at));
      const bt = Math.max(cloudMillis(b.created_at), cloudMillis(b.updated_at));
      return at - bt;
    });

  let current = base;
  const recoveredTurnIds: string[] = [];
  const retryByAssistantId = new Map<string, WhiteboardTurnRetryInfo>();
  const seenComplete = new Set<string>();
  let lastCompleteIndex = -1;
  rows.forEach((row, index) => {
    const raw = typeof row.raw_reply === "string" ? row.raw_reply : "";
    if (row.status === "complete" && raw.trim() && isWhiteboardReplyComplete(raw)) {
      lastCompleteIndex = index;
    }
  });
  const lastRowIndex = rows.length - 1;

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const turnId = cleanId(row.id) || cleanId(row.assistant_message_id);
    const assistantId = cleanId(row.assistant_message_id);
    const userId = cleanId(row.user_message_id);
    const prompt = typeof row.user_prompt === "string" ? row.user_prompt : "";
    const existing = current.messages.find((message) => message.id === assistantId);
    if (existing && existing.content.trim()) continue;
    const status = typeof row.status === "string" ? row.status : "";
    const raw = typeof row.raw_reply === "string" ? row.raw_reply : "";
    if (status === "complete") {
      if (!raw.trim() || !isWhiteboardReplyComplete(raw) || seenComplete.has(assistantId)) {
        continue;
      }
      const next = applyRecoveredTurn(current, row, raw);
      const updatedAssistant = next.messages.find((message) => message.id === assistantId);
      if (updatedAssistant && updatedAssistant.content.trim()) {
        current = next;
        recoveredTurnIds.push(turnId);
        seenComplete.add(assistantId);
      }
      continue;
    }

    // Only the newest journal row can be an unresolved turn. Older failed or
    // pending rows must never resurface after a later completed turn.
    if (index !== lastRowIndex || index < lastCompleteIndex) continue;
    const rowTime = Math.max(cloudMillis(row.created_at), cloudMillis(row.updated_at));
    const hasLocalEmpty = Boolean(existing && !existing.content.trim());
    const assistantIndex = current.messages.findIndex((message) => message.id === assistantId);
    const userIndex = userId
      ? current.messages.findIndex((message) => message.id === userId)
      : -1;
    const anchorIndex = assistantIndex >= 0 ? assistantIndex : userIndex;
    const hasLaterLocalMessage =
      (anchorIndex >= 0 && current.messages.slice(anchorIndex + 1).length > 0) ||
      current.messages.some(
        (message) =>
          typeof message.createdAt === "number" &&
          message.createdAt > rowTime,
      );
    if (hasLaterLocalMessage) continue;
    const isRecent = rowTime >= current.updatedAt - 1_500 || rowTime >= now - 15 * 60_000;
    if (!hasLocalEmpty && !isRecent) continue;

    retryByAssistantId.set(assistantId || turnId, {
      turnId,
      userMessageId: userId,
      assistantMessageId: assistantId,
      prompt,
      status: status || "pending",
    });
    // If the pending question never made it into the local session, keep it
    // as the last retryable message rather than inventing an answer.
    if (!hasLocalEmpty && prompt && !current.messages.some((m) => m.id === userId)) {
      const lastUser = [...current.messages].reverse().find((m) => m.role === "user");
      if (!lastUser || lastUser.content !== prompt) {
        current = {
          ...current,
          messages: [
            ...current.messages,
            {
              id: userId || `msg-recovered-user-${rowTime}`,
              role: "user",
              content: prompt,
              createdAt: rowTime || now,
            },
          ],
        };
      }
    }
  }

  // Remove empty assistant placeholders that can never display. A placeholder
  // after the last user turn belongs to an interrupted turn, so surface Retry
  // for it; stale placeholders before a later turn are cleaned silently.
  const cleanedMessages: WhiteboardMessage[] = [];
  const lastUserIndex = current.messages.reduce(
    (last, message, index) => (message.role === "user" ? index : last),
    -1,
  );
  current.messages.forEach((message, index) => {
    if (message.role === "assistant" && !message.content.trim()) {
      if (index > lastUserIndex && !retryByAssistantId.has(message.id)) {
        const previousUser = [...current.messages.slice(0, index)]
          .reverse()
          .find((entry) => entry.role === "user");
        retryByAssistantId.set(message.id, {
          turnId: message.id,
          userMessageId: previousUser?.id ?? "",
          assistantMessageId: message.id,
          prompt: previousUser?.content ?? "",
          status: "pending",
        });
      }
      return;
    }
    cleanedMessages.push(message);
  });
  if (cleanedMessages.length !== current.messages.length) {
    current = { ...current, messages: cleanedMessages };
  }

  const needsRetry = [...retryByAssistantId.values()];
  const changed =
    recoveredTurnIds.length > 0 ||
    cleanedMessages.length !== base.messages.length ||
    JSON.stringify(current.messages) !== JSON.stringify(base.messages) ||
    JSON.stringify(current.board) !== JSON.stringify(base.board) ||
    current.updatedAt !== base.updatedAt;

  return {
    session: current,
    recoveredTurnIds,
    needsRetry,
    changed,
  };
}
