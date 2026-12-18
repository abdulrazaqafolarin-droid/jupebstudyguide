import { generateEmbedding } from "./textbook-embed.ts";

export interface RetrievedChunk {
  id: string;
  textbook_id: string;
  textbook_title: string;
  content: string;
  similarity: number;
}

export interface CitationReference {
  number: number;
  textbook_title: string;
  textbook_id: string;
  chunk_id: string;
  content: string;
  similarity: number;
}

export interface RAGContext {
  promptBlock: string;
  references: CitationReference[];
}

export interface RetrieveOptions {
  subject?: string;
  /** Restrict to textbook subjects sharing this prefix (e.g. "jamb:"). */
  subjectPrefix?: string;
  maxChunks?: number;
  similarityThreshold?: number;
  /** Resolved Gemini key(s) — vault first. Falls back to env when omitted. */
  embedKeys?: string | string[];
  /**
   * Precomputed query embedding. Pass it (possibly null) to skip the internal
   * embedding call — callers embedding the query themselves should do this so
   * one vector serves both retrieval legs in a single round trip.
   */
  embedding?: number[] | null;
}

export async function retrieveRelevantChunks(
  supabaseUrl: string,
  supabaseKey: string,
  query: string,
  options: RetrieveOptions = {}
): Promise<RetrievedChunk[]> {
  const maxChunks = options.maxChunks ?? 5;
  const threshold = options.similarityThreshold ?? 0.5;

  let embedding: number[] | null;
  if (options.embedding !== undefined) {
    // Caller embedded the query already (shared with the question retriever).
    embedding = options.embedding;
  } else {
    // Do not spend a Gemini embedding call on an empty textbook index. The
    // question-bank RAG is independent and continues even when no PDFs are
    // stored in the shared textbook table.
    try {
      const availability = await fetch(
        `${supabaseUrl}/rest/v1/textbook_chunks?select=id&limit=1`,
        {
          headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` },
          signal: AbortSignal.timeout(2_000),
        },
      );
      if (availability.ok) {
        const rows = await availability.json();
        if (!Array.isArray(rows) || rows.length === 0) return [];
      }
    } catch {
      // A transient availability check failure must not disable textbook RAG.
    }
    embedding = await generateEmbedding(query, options.embedKeys, "RETRIEVAL_QUERY");
  }
  if (!embedding) return [];

  const vectorStr = `[${embedding.join(",")}]`;

  const url = `${supabaseUrl}/rest/v1/rpc/match_textbook_chunks`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({
        query_embedding: vectorStr,
        match_threshold: threshold,
        match_count: maxChunks,
        filter_subject: options.subject || null,
        filter_subject_prefix: options.subjectPrefix || null,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    console.error(`[Retrieve] match_textbook_chunks failed: ${String(err).slice(0, 200)}`);
    return [];
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "unknown");
    console.error(`[Retrieve] pgvector search failed (${res.status}): ${errText.slice(0, 200)}`);
    return [];
  }

  const data = await res.json();
  return (data || []).map((r: { id: string; textbook_id: string; textbook_title: string; content: string; similarity: number }) => ({
    id: r.id,
    textbook_id: r.textbook_id,
    textbook_title: r.textbook_title,
    content: r.content,
    similarity: r.similarity,
  }));
}

export function buildRAGContext(chunks: RetrievedChunk[]): RAGContext {
  if (chunks.length === 0) return { promptBlock: "", references: [] };

  const references: CitationReference[] = chunks.map((c, i) => ({
    number: i + 1,
    textbook_title: c.textbook_title,
    textbook_id: c.textbook_id,
    chunk_id: c.id,
    content: c.content,
    similarity: c.similarity,
  }));

  const sections = chunks.map(
    (c, i) => `[${i + 1}] (from "${c.textbook_title}")\n${c.content}`
  );

  const promptBlock = `\n\n=== RELEVANT TEXTBOOK CONTEXT ===\n${sections.join("\n\n")}\n\n=== INSTRUCTION ===\nUse the above references to answer the student's question. Cite sources using [1], [2], etc. inline. If no reference is relevant, answer from your own knowledge without citations.`;

  return { promptBlock, references };
}

export function serializeReferencesEvent(references: CitationReference[]): string {
  return `data: ${JSON.stringify({ type: "references", references })}\n\n`;
}
