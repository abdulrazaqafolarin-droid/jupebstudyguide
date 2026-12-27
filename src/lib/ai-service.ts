const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/chat-proxy`;
import { supabase } from '@/integrations/supabase/client';
import type { ExamProgramId } from '@/lib/exam-program';
import { friendlyAIError } from '@/lib/user-facing-error';
import { fitAttachmentsForTransport } from '@/lib/ai-attachments';

export interface AIChatAttachment {
  base64: string;
  mimeType: string;
  name: string;
}

export interface AIChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  /** Kept for older callers that send a single photo. */
  attachment?: AIChatAttachment | null;
  /** A photo plus any PDF materials that belong to the lesson. */
  attachments?: AIChatAttachment[] | null;
}

export interface QuestionRef {
  question_id: string;
  subject: string;
  year: number;
  category: string;
  exam_program_id?: ExamProgramId;
}

export interface WhiteboardGroundingReference {
  kind: "textbook" | "question";
  /** Compact verified metadata label — never source/answer content. */
  label: string;
}

export interface WhiteboardTurnJournalPayload {
  sessionId: string;
  turnId: string;
  userMessageId: string;
  assistantMessageId: string;
  sessionTitle?: string;
  sessionSubject?: string;
  sessionMode?: "live" | "notes";
}

export interface StreamCallbacks {
  onDelta: (text: string) => void;
  onDone: () => void;
  onError: (err: string) => void;
  /** Past-bank questions the backend retrieved for this reply (RAG). */
  onQuestionReferences?: (refs: QuestionRef[]) => void;
  /** Compact verified textbook/question metadata for whiteboard grounding. */
  onGrounding?: (refs: WhiteboardGroundingReference[]) => void;
}

/** Re-exported from the small transcription client so page mocks stay light. */
export { transcribeAudio } from "@/lib/speech-transcription";

interface OutboundMessage {
  role: string;
  content: string;
  /** Single-file shape kept for deployed chat-proxy versions. */
  attachment?: AIChatAttachment;
  /** Additional files when a lesson sends an image and one or more PDFs. */
  attachments?: AIChatAttachment[];
}

async function getAuthToken(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.access_token) return session.access_token;
  throw new Error("No authenticated session");
}

function buildMessages(system: string, history: AIChatMessage[], ragContext?: string): OutboundMessage[] {
  const msgs: OutboundMessage[] = [];
  let systemContent = system;
  if (ragContext) {
    systemContent += `\n\n--- REFERENCE MATERIAL FROM TEXTBOOKS ---\n${ragContext}\n\nUse the above reference material to answer questions when relevant. If the material doesn't contain the answer, use your own knowledge.`;
  }
  msgs.push({ role: "system", content: systemContent });
  let attachmentCharsUsed = 0;
  for (const m of history) {
    if (m.role === "system") continue;
    const candidates = [
      ...(m.attachment?.base64 ? [m.attachment] : []),
      ...(m.attachments ?? []).filter((attachment) => attachment?.base64),
    ];
    const fitted = fitAttachmentsForTransport(candidates, attachmentCharsUsed);
    attachmentCharsUsed = fitted.used;
    const attachments = fitted.accepted;
    msgs.push({
      role: m.role,
      content: m.content,
      ...(attachments.length === 1
        ? { attachment: attachments[0] }
        : attachments.length > 1
          ? { attachment: attachments[0], attachments: attachments.slice(1) }
          : {}),
    });
  }
  return msgs;
}

/** How long to wait for response headers before giving up. Must exceed
 * chat-proxy's worst case (RAG ~6s + stream election ~15s + non-stream
 * fallback ~12s + overhead) so the client doesn't kill work the server is
 * still completing. Once headers arrive, the stall watchdog owns the body
 * (matching the server's own 45s idle watchdog). */
const PRE_HEADERS_TIMEOUT_MS = 60_000;

export async function streamChat(
  systemPrompt: string,
  messages: AIChatMessage[],
  callbacks: StreamCallbacks,
  ragContext?: string,
  subject?: string,
  /** Caller-initiated stop (stop button). When aborted, the partial answer
   * is kept and the stream resolves via onDone — never as an error. */
  signal?: AbortSignal,
  /** Full active question/topic context for question-bank retrieval (not just the short prompt). */
  retrievalQuery?: string,
  examProgramId: ExamProgramId = "jupeb",
  /** Query embedding already computed by the browser for local textbook RAG;
   *  chat-proxy reuses it for server retrieval instead of calling Gemini twice. */
  queryEmbedding?: number[],
  /** Optional server-side task hint (for example "whiteboard") used for
   *  feature-specific model routing and latency budgets. */
  task?: string,
  /** Server-side turn journal metadata for resumable whiteboard replies. */
  whiteboardTurn?: WhiteboardTurnJournalPayload,
): Promise<void> {
  const ac = new AbortController();
  let timedOut = false;
  // Whiteboard can spend up to 100s electing a reasoning-model stream and then
  // another 100s on the non-streaming fallback, so allow the full server window.
  const preHeadersTimeoutMs =
    task === "whiteboard"
      ? 220_000
      : task === "whiteboard_call"
        ? 45_000
        : PRE_HEADERS_TIMEOUT_MS;
  const preHeadersTimer = setTimeout(() => { timedOut = true; ac.abort(); }, preHeadersTimeoutMs);
  const relayAbort = () => ac.abort();
  if (signal?.aborted) ac.abort();
  else signal?.addEventListener("abort", relayAbort, { once: true });
  const STALL_TIMEOUT_MESSAGE = "The tutor took too long to respond. Please try again.";
  let stallTimedOut = false;

  try {
    const token = await getAuthToken();
    const msgs = buildMessages(systemPrompt, messages, ragContext);

    const res = await fetch(FUNCTION_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        systemPrompt,
        messages: msgs,
        subject: subject || undefined,
        retrievalQuery: retrievalQuery?.trim() || undefined,
        examProgramId,
        ...(queryEmbedding && queryEmbedding.length === 768 ? { queryEmbedding } : {}),
        ...(task ? { task } : {}),
        ...(whiteboardTurn ? { whiteboardTurn } : {}),
      }),
      signal: ac.signal,
    });
    // Headers in: the body is governed by the stall watchdog, not the timer.
    clearTimeout(preHeadersTimer);

    if (!res.ok) {
      const body = await res.text();
      // Keep the technical detail in the console; the student sees the
      // curated copy from friendlyAIError below.
      console.warn(`AI request failed (${res.status}):`, body.slice(0, 400));
      throw new Error(body || `Request failed with status ${res.status}`);
    }

    const reader = res.body?.getReader();
    if (!reader) throw new Error("No response body");

    const decoder = new TextDecoder();
    let buffer = "";
    let receivedContent = false;
    let streamError: string | null = null;
    let lastChunkAt = Date.now();
    let finished = false;
    // Whiteboard lessons use a reasoning model that may think for tens of
    // seconds before the first content delta; give it the same longer budget
    // as the server's per-call stream idle timeout.
    const STALL_TIMEOUT_MS =
      task === "whiteboard" ? 120_000 : task === "whiteboard_call" ? 35_000 : 45_000;

    // Stall watchdog: a silent stream is cancelled and surfaced as an error
    // (never a clean onDone, which would leave the student with a blank reply).
    void (async () => {
      while (!finished) {
        await new Promise((r) => setTimeout(r, 1000));
        if (!finished && Date.now() - lastChunkAt > STALL_TIMEOUT_MS) {
          stallTimedOut = true;
          try { await reader.cancel("stall timeout"); } catch { /* already closed */ }
          ac.abort();
          return;
        }
      }
    })();

    try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      lastChunkAt = Date.now();
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data: ")) continue;
        const data = trimmed.slice(6).trim();
        if (data === "[DONE]") {
          if (stallTimedOut) {
            callbacks.onError(STALL_TIMEOUT_MESSAGE);
            return;
          }
          if (streamError && !receivedContent) {
            console.warn("[AI] stream error:", streamError);
            callbacks.onError(friendlyAIError(streamError));
            return;
          }
          callbacks.onDone();
          return;
        }
        try {
          const parsed = JSON.parse(data);
          if (typeof parsed.error === "string" && parsed.error) {
            streamError = parsed.error;
            continue;
          }
          if (parsed.type === "question-references" && Array.isArray(parsed.references)) {
            try { callbacks.onQuestionReferences?.(parsed.references as QuestionRef[]); } catch { /* never break stream */ }
            continue;
          }
          if (parsed.type === "whiteboard-grounding" && Array.isArray(parsed.references)) {
            const refs: WhiteboardGroundingReference[] = [];
            for (const entry of parsed.references as Array<{ kind?: unknown; label?: unknown }>) {
              if (refs.length >= 5) break;
              if (entry?.kind !== "textbook" && entry?.kind !== "question") continue;
              if (typeof entry.label !== "string") continue;
              const label = entry.label.replace(/\s+/g, " ").trim().slice(0, 72);
              if (!label) continue;
              if (refs.some((ref) => ref.kind === entry.kind && ref.label.toLowerCase() === label.toLowerCase())) continue;
              refs.push({ kind: entry.kind, label });
            }
            if (refs.length > 0) {
              try { callbacks.onGrounding?.(refs); } catch { /* never break stream */ }
            }
            continue;
          }
          // Textbook citations event (legacy) — informational only.
          if (parsed.type === "references") continue;
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            receivedContent = true;
            callbacks.onDelta(delta);
          }
        } catch (e) { console.warn('AI stream parse error:', e); }
      }
    }
    if (stallTimedOut) {
      callbacks.onError(STALL_TIMEOUT_MESSAGE);
      return;
    }
    if (streamError && !receivedContent) {
      console.warn("[AI] stream error:", streamError);
      callbacks.onError(friendlyAIError(streamError));
      return;
    }
    callbacks.onDone();
    } finally {
      finished = true;
    }
  } catch (err) {
    // User pressed stop → keep the partial answer and finish cleanly.
    if (signal?.aborted) {
      callbacks.onDone();
      return;
    }
    if (stallTimedOut) {
      callbacks.onError(STALL_TIMEOUT_MESSAGE);
      return;
    }
    if (timedOut) {
      callbacks.onError("The tutor took too long to respond. Please try again.");
      return;
    }
    console.warn("[AI] request error:", err);
    callbacks.onError(friendlyAIError(err));
  } finally {
    clearTimeout(preHeadersTimer);
    signal?.removeEventListener("abort", relayAbort);
  }
}

export async function chatCompletion(
  systemPrompt: string,
  messages: AIChatMessage[],
  ragContext?: string,
  task?: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let full = "";
    streamChat(systemPrompt, messages, {
      onDelta: (t) => { full += t; },
      onDone: () => resolve(full),
      onError: (e) => reject(new Error(e)),
    }, ragContext, undefined, undefined, undefined, undefined, undefined, task);
  });
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const token = await getAuthToken();

  const res = await fetch(FUNCTION_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "embed", text }),
    signal: AbortSignal.timeout(30000),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Embedding error (${res.status}): ${body}`);
  }

  const data = await res.json();
  if (!isValidEmbedding(data?.embedding)) {
    throw new Error("Empty or invalid embedding returned");
  }
  return data.embedding as number[];
}

function isValidEmbedding(value: unknown): value is number[] {
  return Array.isArray(value)
    && value.length === 768
    && value.every((entry) => typeof entry === "number" && Number.isFinite(entry));
}

/**
 * Embed up to 25 chunks in one request using the separate embedding quota
 * (so textbook indexing never eats the tutor's daily/burst AI allowance).
 * Returns null entries for chunks the provider failed to embed.
 */
export async function generateEmbeddingsBatch(texts: string[]): Promise<(number[] | null)[]> {
  if (texts.length === 0) return [];
  const token = await getAuthToken();
  const res = await fetch(FUNCTION_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "embed-chunks", texts }),
    signal: AbortSignal.timeout(35000),
  });
  if (!res.ok) {
    const body = await res.text();
    console.warn(`Embedding batch failed (${res.status}):`, body.slice(0, 300));
    throw new Error(`Embedding error (${res.status}): ${body}`);
  }
  const data = await res.json();
  if (!Array.isArray(data.embeddings) || data.embeddings.length !== texts.length) {
    throw new Error("Invalid embedding batch response");
  }
  return data.embeddings.map((embedding: unknown) =>
    isValidEmbedding(embedding) ? embedding : null,
  );
}
