/**
 * Local, per-attempt safety net for shared CBT answers. Every selection is
 * written here before the network call, so a dead connection, reload, or
 * accidentally closed app never loses answers. Entries are removed as soon as
 * the server confirms the exact same selection.
 */

export const SHARED_QUIZ_DRAFT_PREFIX = "rutex.shared-quiz-draft.v1:";

export type SharedQuizDraftAnswers = Record<string, string>;

interface StoredDraft {
  version: 1;
  answers: SharedQuizDraftAnswers;
  updatedAt: string;
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function draftKey(attemptId: string): string {
  return `${SHARED_QUIZ_DRAFT_PREFIX}${attemptId}`;
}

function normalizeAnswers(value: unknown): SharedQuizDraftAnswers {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const answers: SharedQuizDraftAnswers = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const sequence = Number(key);
    if (!Number.isInteger(sequence) || sequence < 1 || sequence > 200) continue;
    if (typeof raw !== "string") continue;
    const label = raw.trim().toUpperCase();
    if (!label || label.length > 8) continue;
    answers[String(sequence)] = label;
  }
  return answers;
}

export function readSharedQuizDraft(
  attemptId: string,
  storage: Storage | null = defaultStorage(),
): SharedQuizDraftAnswers {
  if (!attemptId || !storage) return {};
  try {
    const raw = storage.getItem(draftKey(attemptId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<StoredDraft> | null;
    if (!parsed || parsed.version !== 1) return {};
    return normalizeAnswers(parsed.answers);
  } catch {
    return {};
  }
}

export function writeSharedQuizDraft(
  attemptId: string,
  answers: SharedQuizDraftAnswers,
  storage: Storage | null = defaultStorage(),
): void {
  if (!attemptId || !storage) return;
  const clean = normalizeAnswers(answers);
  try {
    if (Object.keys(clean).length === 0) {
      storage.removeItem(draftKey(attemptId));
      return;
    }
    const payload: StoredDraft = {
      version: 1,
      answers: clean,
      updatedAt: new Date().toISOString(),
    };
    storage.setItem(draftKey(attemptId), JSON.stringify(payload));
  } catch {
    // Storage may be full or unavailable in private browsing; live autosave
    // and the in-memory pending map still protect the attempt.
  }
}

export function clearSharedQuizDraft(
  attemptId: string,
  storage: Storage | null = defaultStorage(),
): void {
  if (!attemptId || !storage) return;
  try {
    storage.removeItem(draftKey(attemptId));
  } catch {
    // Ignore unavailable storage.
  }
}

/**
 * Drop drafts that no longer correspond to a real question/option in the
 * loaded attempt, so stale data from another quiz can never be replayed.
 */
export function filterSharedQuizDraft(
  draft: SharedQuizDraftAnswers,
  questions: Array<{ sequence: number; options: Array<{ label: string }> }>,
): SharedQuizDraftAnswers {
  const bySequence = new Map<number, Set<string>>();
  for (const question of questions) {
    bySequence.set(
      question.sequence,
      new Set(question.options.map((option) => option.label.trim().toUpperCase())),
    );
  }
  const filtered: SharedQuizDraftAnswers = {};
  for (const [key, raw] of Object.entries(normalizeAnswers(draft))) {
    const sequence = Number(key);
    const label = raw.trim().toUpperCase();
    if (bySequence.get(sequence)?.has(label)) filtered[String(sequence)] = label;
  }
  return filtered;
}
