import { getVaultKeys } from "./keyVault.ts";
import { DEFAULT_GEMINI_EMBED_MODEL } from "./ai-task-routing.ts";

const EMBED_BASE = "https://generativelanguage.googleapis.com/v1beta";
function resolveEmbedModel(): string {
  try {
    return Deno.env.get("GEMINI_EMBED_MODEL") || DEFAULT_GEMINI_EMBED_MODEL;
  } catch {
    return DEFAULT_GEMINI_EMBED_MODEL;
  }
}
const EMBED_MODEL = resolveEmbedModel();
// Must match VECTOR(768) in textbook_chunks / study_question_embeddings.
export const EMBED_DIMS = 768;
type EmbedTaskType = "RETRIEVAL_QUERY" | "RETRIEVAL_DOCUMENT";

/** Last Gemini embedding error (diagnostics for admin embed-batch). */
export let lastEmbedError: string | null = null;

/**
 * Resolve ALL usable Gemini API keys for embeddings: vault keys in priority
 * order, GEMINI_API_KEY env last. Multiple keys allow failover when one is
 * rate-limited (429) — critical for backfills.
 */
export async function resolveEmbedKeys(
  supabaseUrl: string,
  serviceKey: string,
  encryptionSecret: string | undefined
): Promise<string[]> {
  const keys: string[] = [];
  if (encryptionSecret) {
    try {
      const vaultKeys = await getVaultKeys(supabaseUrl, serviceKey, encryptionSecret, "gemini");
      for (const k of vaultKeys) keys.push(k.apiKey);
    } catch (err) {
      console.warn("[Embed] vault key lookup failed, trying env:", String(err).slice(0, 120));
    }
  }
  const envKey = Deno.env.get("GEMINI_API_KEY");
  if (envKey) keys.push(envKey);
  return keys;
}

/** Legacy single-key resolver (first usable key or null). */
export async function resolveEmbedKey(
  supabaseUrl: string,
  serviceKey: string,
  encryptionSecret: string | undefined
): Promise<string | null> {
  const keys = await resolveEmbedKeys(supabaseUrl, serviceKey, encryptionSecret);
  if (keys.length === 0) console.warn("[Embed] No Gemini key available — embeddings unavailable");
  return keys[0] || null;
}

function withTimeoutSignal(
  timeoutMs: number,
  external?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    try {
      controller.abort(new DOMException("Embedding timed out", "TimeoutError"));
    } catch {
      controller.abort();
    }
  }, Math.max(1, timeoutMs));
  const onAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else external.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener("abort", onAbort);
    },
  };
}

/** Overall wall clock cap for a single-embedding call across all keys. */
const EMBED_TOTAL_BUDGET_MS = 20_000;

export async function generateEmbedding(
  text: string,
  apiKey?: string | string[],
  taskType: EmbedTaskType = "RETRIEVAL_QUERY",
  signal?: AbortSignal
): Promise<number[] | null> {
  const keys = Array.isArray(apiKey) ? apiKey : apiKey ? [apiKey] : [];
  if (keys.length === 0) {
    const envKey = Deno.env.get("GEMINI_API_KEY");
    if (envKey) keys.push(envKey);
  }
  if (keys.length === 0) {
    console.warn("[Embed] No Gemini key available — embeddings unavailable");
    return null;
  }
  // Fail over across keys (e.g. 429 on the first) before giving up, but bound
  // the whole loop so N keys cannot multiply the per-key timeout by N.
  const deadline = Date.now() + EMBED_TOTAL_BUDGET_MS;
  for (const key of keys) {
    if (signal?.aborted) return null;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const vec = await geminiEmbed(text, key, taskType, signal, Math.min(15_000, remaining));
    if (vec) return vec;
  }
  return null;
}

export async function generateEmbeddings(
  texts: string[],
  apiKey?: string | string[],
  taskType: EmbedTaskType = "RETRIEVAL_DOCUMENT"
): Promise<(number[] | null)[]> {
  return generateEmbeddingBatch(texts, apiKey, taskType, 20);
}

/**
 * Batch document embeddings for backfills. Uses Gemini's batch endpoint so a
 * 40-chunk page costs one request instead of forty, then fails over across
 * keys when a key is rate-limited.
 */
export async function generateEmbeddingBatch(
  texts: string[],
  apiKey?: string | string[],
  taskType: EmbedTaskType = "RETRIEVAL_DOCUMENT",
  chunkSize = 20,
  signal?: AbortSignal,
): Promise<(number[] | null)[]> {
  const keys = Array.isArray(apiKey) ? apiKey : apiKey ? [apiKey] : [];
  if (keys.length === 0) {
    const envKey = Deno.env.get("GEMINI_API_KEY");
    if (envKey) keys.push(envKey);
  }
  if (keys.length === 0) {
    console.warn("[Embed] No Gemini key available — embeddings unavailable");
    return texts.map(() => null);
  }

  const results: (number[] | null)[] = texts.map(() => null);
  for (let start = 0; start < texts.length; start += chunkSize) {
    if (signal?.aborted) break;
    const chunk = texts.slice(start, start + chunkSize);
    let vectors: (number[] | null)[] | null = null;
    for (const key of keys) {
      if (signal?.aborted) break;
      vectors = await geminiEmbedBatch(chunk, key, taskType, signal);
      if (vectors) break;
    }
    if (!vectors) continue;
    for (let index = 0; index < vectors.length; index += 1) {
      results[start + index] = vectors[index];
    }
  }
  return results;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

// Batches run for hours and one exhausted key should not add a 15 second
// backoff to every page. Park a key briefly after a 429, then try it again.
const batchKeyCooldowns = new Map<string, number>();

async function geminiEmbedBatch(
  texts: string[],
  key: string,
  taskType: EmbedTaskType,
  signal?: AbortSignal,
): Promise<(number[] | null)[] | null> {
  if (signal?.aborted) return null;
  if ((batchKeyCooldowns.get(key) ?? 0) > Date.now()) return null;

  const body = JSON.stringify({
    requests: texts.map((text) => ({
      model: `models/${EMBED_MODEL}`,
      content: { parts: [{ text }] },
      taskType,
      outputDimensionality: EMBED_DIMS,
    })),
  });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (signal?.aborted) return null;
    const { signal: attemptSignal, cleanup } = withTimeoutSignal(signal ? 24_000 : 60_000, signal);
    try {
      const res = await fetch(
        `${EMBED_BASE}/models/${EMBED_MODEL}:batchEmbedContents`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body,
          signal: attemptSignal,
        },
      );
      if (!res.ok) {
        const err = await res.text().catch(() => "unknown");
        if (signal?.aborted) return null;
        lastEmbedError = `Gemini batch error (${res.status}): ${err.slice(0, 900)}`;
        console.error(`[Embed] ${lastEmbedError}`);
        if (res.status === 429) {
          // A quota/rate-limited key is the common case during a backfill.
          // Fail over immediately instead of blocking the page for seconds.
          batchKeyCooldowns.set(key, Date.now() + 60_000);
          return null;
        }
        if (res.status >= 500) {
          await abortableSleep(1_000 * 2 ** attempt, signal);
          continue;
        }
        return null;
      }
      const data = await res.json();
      const embeddings = Array.isArray(data.embeddings) ? data.embeddings : [];
      const vectors = embeddings.map((entry: { values?: number[] }) =>
        Array.isArray(entry.values) && entry.values.length === EMBED_DIMS ? entry.values : null
      );
      if (vectors.length !== texts.length) {
        lastEmbedError = `batch returned ${vectors.length} vectors for ${texts.length} inputs`;
        return null;
      }
      batchKeyCooldowns.delete(key);
      lastEmbedError = null;
      return vectors;
    } catch (err) {
      if (signal?.aborted) return null;
      lastEmbedError = `Gemini batch request failed: ${String(err).slice(0, 160)}`;
      console.error(`[Embed] ${lastEmbedError}`);
      await abortableSleep(1_000 * 2 ** attempt, signal);
    } finally {
      cleanup();
    }
  }
  return null;
}

async function geminiEmbed(
  text: string,
  key: string,
  taskType: EmbedTaskType,
  externalSignal?: AbortSignal,
  timeoutMs = 15_000,
): Promise<number[] | null> {
  const { signal, cleanup } = withTimeoutSignal(timeoutMs, externalSignal);
  try {
    const res = await fetch(
      `${EMBED_BASE}/models/${EMBED_MODEL}:embedContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          model: `models/${EMBED_MODEL}`,
          content: { parts: [{ text }] },
          taskType,
          outputDimensionality: EMBED_DIMS,
        }),
        // A stalled embed call must never hang the whole chat request.
        signal,
      }
    );
    if (!res.ok) {
      const err = await res.text().catch(() => "unknown");
      lastEmbedError = `Gemini error (${res.status}): ${err.slice(0, 200)}`;
      console.error(`[Embed] ${lastEmbedError}`);
      return null;
    }
    const data = await res.json();
    const values = data.embedding?.values || null;
    if (!values || values.length !== EMBED_DIMS) {
      lastEmbedError = `unexpected dims: got ${values?.length}, want ${EMBED_DIMS}`;
      console.error(`[Embed] ${lastEmbedError}`);
      return null;
    }
    lastEmbedError = null;
    return values;
  } catch (err) {
    if (externalSignal?.aborted) {
      console.warn("[Embed] Gemini request aborted:", String(err).slice(0, 120));
    } else {
      console.error("[Embed] Gemini request failed:", String(err));
    }
    return null;
  } finally {
    cleanup();
  }
}

/**
 * Embed a retrieval query with a hard wall-clock budget. Retrieval must never
 * take down the chat turn, so the embedding call is allowed at most
 * `budgetMs` before resolving to null (the caller then falls back to lexical
 * matching / no vector leg). The timeout aborts the underlying fetch too, so
 * abandoned requests stop consuming provider quota.
 */
export async function embedQueryWithBudget(
  query: string,
  apiKey: string | string[] | undefined,
  budgetMs = 6_500,
  externalSignal?: AbortSignal,
): Promise<number[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    try {
      controller.abort(new DOMException("embedding budget exceeded", "TimeoutError"));
    } catch {
      controller.abort();
    }
  }, Math.max(1, budgetMs));
  const onAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason);
    else externalSignal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    return await generateEmbedding(query, apiKey, "RETRIEVAL_QUERY", controller.signal);
  } catch (err) {
    console.warn("[Embed] query embedding unavailable:", String(err).slice(0, 160));
    return null;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onAbort);
  }
}
