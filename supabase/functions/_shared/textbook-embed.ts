import { getVaultKeys } from "./keyVault.ts";

const EMBED_BASE = "https://generativelanguage.googleapis.com/v1beta";
const EMBED_MODEL = "gemini-embedding-001";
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

export async function generateEmbedding(
  text: string,
  apiKey?: string | string[],
  taskType: EmbedTaskType = "RETRIEVAL_QUERY"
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
  // Fail over across keys (e.g. 429 on the first) before giving up.
  for (const key of keys) {
    const vec = await geminiEmbed(text, key, taskType);
    if (vec) return vec;
  }
  return null;
}

export async function generateEmbeddings(
  texts: string[],
  apiKey?: string | string[],
  taskType: EmbedTaskType = "RETRIEVAL_DOCUMENT"
): Promise<(number[] | null)[]> {
  return Promise.all(texts.map((t) => generateEmbedding(t, apiKey, taskType)));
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
    const chunk = texts.slice(start, start + chunkSize);
    let vectors: (number[] | null)[] | null = null;
    for (const key of keys) {
      vectors = await geminiEmbedBatch(chunk, key, taskType);
      if (vectors) break;
    }
    if (!vectors) continue;
    for (let index = 0; index < vectors.length; index += 1) {
      results[start + index] = vectors[index];
    }
  }
  return results;
}

// Batches run for hours and one exhausted key should not add a 15 second
// backoff to every page. Park a key briefly after a 429, then try it again.
const batchKeyCooldowns = new Map<string, number>();

async function geminiEmbedBatch(
  texts: string[],
  key: string,
  taskType: EmbedTaskType,
): Promise<(number[] | null)[] | null> {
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
    try {
      const res = await fetch(
        `${EMBED_BASE}/models/${EMBED_MODEL}:batchEmbedContents`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body,
          signal: AbortSignal.timeout(60_000),
        },
      );
      if (!res.ok) {
        const err = await res.text().catch(() => "unknown");
        lastEmbedError = `Gemini batch error (${res.status}): ${err.slice(0, 900)}`;
        console.error(`[Embed] ${lastEmbedError}`);
        if (res.status === 429) {
          // A quota/rate-limited key is the common case during a backfill.
          // Fail over immediately instead of blocking the page for seconds.
          batchKeyCooldowns.set(key, Date.now() + 60_000);
          return null;
        }
        if (res.status >= 500) {
          await new Promise((resolve) => setTimeout(resolve, 1_000 * 2 ** attempt));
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
      lastEmbedError = `Gemini batch request failed: ${String(err).slice(0, 160)}`;
      console.error(`[Embed] ${lastEmbedError}`);
      await new Promise((resolve) => setTimeout(resolve, 1_000 * 2 ** attempt));
    }
  }
  return null;
}

async function geminiEmbed(
  text: string,
  key: string,
  taskType: EmbedTaskType
): Promise<number[] | null> {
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
        signal: AbortSignal.timeout(15_000),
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
    console.error("[Embed] Gemini request failed:", String(err));
    return null;
  }
}

/**
 * Embed a retrieval query with a hard wall-clock budget. Retrieval must never
 * take down the chat turn, so the embedding call is allowed at most
 * `budgetMs` before resolving to null (the caller then falls back to lexical
 * matching / no vector leg).
 */
export async function embedQueryWithBudget(
  query: string,
  apiKey: string | string[] | undefined,
  budgetMs = 6_500,
): Promise<number[] | null> {
  const embeddingPromise = generateEmbedding(query, apiKey, "RETRIEVAL_QUERY")
    .catch((err) => {
      console.warn("[Embed] query embedding unavailable:", String(err).slice(0, 160));
      return null;
    });
  return await new Promise<number[] | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), budgetMs);
    void embeddingPromise.then((embedding) => {
      clearTimeout(timer);
      resolve(embedding);
    });
  });
}
