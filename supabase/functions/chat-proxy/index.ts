import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS_HEADERS, SSE_HEADERS, aiChatStream, aiChatText, guardAiAccess } from "../_shared/ai.ts";
import { retrieveRelevantChunks, buildRAGContext, serializeReferencesEvent, type RetrievedChunk } from "../_shared/textbook-retrieve.ts";
import {
  retrieveRelevantQuestions,
  buildQuestionRAGContext,
  serializeQuestionReferencesEvent,
  buildQuestionRetrievalQuery,
  getRequestedQuestionCount,
  type RetrievedQuestion,
} from "../_shared/question-retrieve.ts";
import {
  embedQueryWithBudget,
  generateEmbeddingBatch,
  resolveEmbedKeys,
  lastEmbedError,
} from "../_shared/textbook-embed.ts";

interface InboundAttachment {
  base64?: string;
  mimeType?: string;
  name?: string;
}

interface InboundMessage {
  role: string;
  content?: string;
  attachment?: InboundAttachment | null;
  attachments?: InboundAttachment[] | null;
}

interface RagOutcome {
  chunks: RetrievedChunk[];
  questions: RetrievedQuestion[];
}

/** Total wall-clock budget for embedding + both retrieval legs before the model call. */
const RAG_TOTAL_BUDGET_MS = 6_000;
/** Slice of that budget an interactive embedding call may consume. */
const RAG_EMBED_BUDGET_MS = 3_500;
/** Budget for a direct client `embed` request. */
const EMBED_ACTION_BUDGET_MS = 12_000;
/** Fast structured-output model for the whiteboard feature on NVIDIA. */
const WHITEBOARD_NVIDIA_MODEL = "thinkingmachines/inkling-2-mini";
const WHITEBOARD_MAX_TOKENS = 4_096;
/** Reasoning models may think for tens of seconds before response headers/deltas. */
const WHITEBOARD_ELECTION_DEADLINE_MS = 100_000;
const WHITEBOARD_HEADERS_TIMEOUT_MS = 100_000;
const WHITEBOARD_TEXT_TIMEOUT_MS = 100_000;
const WHITEBOARD_STREAM_IDLE_TIMEOUT_MS = 120_000;

// Bounded request limits: these endpoints are callable by any signed-in
// student, so large bodies must be rejected before they reach paid model
// providers or get persisted in chat history.
const MAX_EMBED_TEXT_CHARS = 8_000;
const MAX_CHAT_MESSAGES = 60;
const MAX_MESSAGE_CHARS = 20_000;
const MAX_ATTACHMENT_BASE64_CHARS = 6_000_000;
const MAX_TOTAL_ATTACHMENT_BASE64_CHARS = 12_000_000;
const MAX_SYSTEM_PROMPT_CHARS = 20_000;
const MAX_RETRIEVAL_QUERY_CHARS = 4_000;

function jsonError(message: string, status = 400): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return new Response(
      JSON.stringify({ error: "Authentication required" }),
      { status: 401, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);
  const token = authHeader.replace("Bearer ", "");
  const { data: { user }, error: userError } = await supabase.auth.getUser(token);
  if (userError || !user) {
    return new Response(
      JSON.stringify({ error: "Invalid authentication" }),
      { status: 401, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }

  try {
    const encoder = new TextEncoder();
    const { action, systemPrompt, messages, text, texts, subject, retrievalQuery, examProgramId, queryEmbedding: clientEmbedding, task } = await req.json();
    if (examProgramId !== undefined && examProgramId !== "jupeb" && examProgramId !== "jamb") {
      return jsonError("Unsupported examination programme");
    }
    const programme = examProgramId === "jamb" ? "jamb" : "jupeb";
    if (task !== undefined && (typeof task !== "string" || task.length > 64)) {
      return jsonError("task is invalid");
    }
    const isWhiteboard = task === "whiteboard";

    const isEmbedAction = action === "embed";
    const isEmbedChunksAction = action === "embed-chunks";
    const isEmbedBatchAction = action === "embed-batch";
    let suppliedEmbedding: number[] | null = null;

    // Validate cheap request shape BEFORE charging quota, so malformed or
    // oversized requests do not burn limits.
    if (isEmbedAction) {
      if (typeof text !== "string" || text.length === 0 || text.length > MAX_EMBED_TEXT_CHARS) {
        return jsonError(`text must be 1-${MAX_EMBED_TEXT_CHARS} characters`);
      }
    } else if (isEmbedBatchAction || isEmbedChunksAction) {
      if (!Array.isArray(texts) || texts.length === 0 || texts.length > 25) {
        return jsonError("texts must be an array of 1-25 strings");
      }
      if (texts.some((t: unknown) => typeof t !== "string" || t.length === 0 || t.length > MAX_EMBED_TEXT_CHARS)) {
        return jsonError(`each text must be 1-${MAX_EMBED_TEXT_CHARS} characters`);
      }
    } else {
      if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_CHAT_MESSAGES) {
        return jsonError(`messages must contain 1-${MAX_CHAT_MESSAGES} entries`);
      }
      let base64Budget = 0;
      for (const rawMsg of messages) {
        const m = rawMsg as InboundMessage;
        if (!m || typeof m !== "object") return jsonError("Invalid message");
        if (typeof m.content === "string" && m.content.length > MAX_MESSAGE_CHARS) {
          return jsonError("Message is too long", 413);
        }
        const attachments = [m.attachment, ...(Array.isArray(m.attachments) ? m.attachments : [])];
        for (const attachment of attachments) {
          const b64 = attachment?.base64;
          if (b64 === undefined) continue;
          if (typeof b64 !== "string" || b64.length > MAX_ATTACHMENT_BASE64_CHARS) {
            return jsonError("Attachment is too large", 413);
          }
          base64Budget += b64.length;
          if (base64Budget > MAX_TOTAL_ATTACHMENT_BASE64_CHARS) {
            return jsonError("Too many or oversized attachments", 413);
          }
        }
      }
      if (systemPrompt !== undefined && (typeof systemPrompt !== "string" || systemPrompt.length > MAX_SYSTEM_PROMPT_CHARS)) {
        return jsonError("systemPrompt is too long", 413);
      }
      if (retrievalQuery !== undefined && (typeof retrievalQuery !== "string" || retrievalQuery.length > MAX_RETRIEVAL_QUERY_CHARS)) {
        return jsonError("retrievalQuery is too long", 413);
      }
      if (subject !== undefined && (typeof subject !== "string" || subject.length > 200)) {
        return jsonError("subject is invalid");
      }
      // The browser already embeds the user's message for its local textbook
      // index. Accepting that 768-dim vector here avoids paying for a second
      // Gemini embedding call (and cuts RAG latency) for the exact same text.
      // Values are bounds-checked and only ever used as cosine-search input.
      suppliedEmbedding = Array.isArray(clientEmbedding)
        && clientEmbedding.length === 768
        && clientEmbedding.every((v: unknown) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 10)
        ? (clientEmbedding as number[])
        : null;
    }

    const blocked = await guardAiAccess(
      supabase,
      user,
      programme,
      token,
      isEmbedAction || isEmbedChunksAction ? "embed" : "chat",
    );
    if (blocked) return blocked;

    // Single embedding (client use). Vault keys first, env fallback.
    if (isEmbedAction) {
      const embedKeys = await resolveEmbedKeys(supabaseUrl, supabaseKey, Deno.env.get("KEY_ENCRYPTION_SECRET"));
      if (embedKeys.length === 0) {
        return new Response(
          JSON.stringify({ embedding: [], error: "Search is temporarily unavailable. Please try again." }),
          { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
      const embedding = await embedQueryWithBudget(text as string, embedKeys, EMBED_ACTION_BUDGET_MS);
      if (!embedding) {
        return new Response(
          JSON.stringify({ embedding: [], error: "Search is temporarily unavailable. Please try again." }),
          { status: 502, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ embedding }),
        { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    // Client-facing batch embeddings for textbook indexing (up to 25 chunks
    // per call). Uses the separate embedding quota so uploading a textbook
    // never consumes the student's 100/day tutor quota or 20/min chat burst.
    if (isEmbedChunksAction) {
      const embedKeys = await resolveEmbedKeys(supabaseUrl, supabaseKey, Deno.env.get("KEY_ENCRYPTION_SECRET"));
      if (embedKeys.length === 0) {
        return new Response(
          JSON.stringify({ error: "Embedding service unavailable. Please try again." }),
          { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
      const batchController = new AbortController();
      const batchTimer = setTimeout(() => batchController.abort(), 25_000);
      let embeddings: (number[] | null)[];
      try {
        embeddings = await generateEmbeddingBatch(
          texts as string[],
          embedKeys,
          "RETRIEVAL_DOCUMENT",
          25,
          batchController.signal,
        );
      } finally {
        clearTimeout(batchTimer);
      }
      if (batchController.signal.aborted) {
        return jsonError("Embedding service timed out. Please try again.", 504);
      }
      return new Response(
        JSON.stringify({ embeddings }),
        { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    // Admin-only batch embeddings for backfilling the question-bank index.
    // Body: { action: "embed-batch", texts: string[] } (max 25 per call).
    if (isEmbedBatchAction) {
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("user_id", user.id)
        .maybeSingle();
      if (profileError) {
        return jsonError("Could not verify admin permissions", 503);
      }
      if (!profile?.is_admin) {
        return jsonError("Admin only", 403);
      }
      const embedKeys = await resolveEmbedKeys(supabaseUrl, supabaseKey, Deno.env.get("KEY_ENCRYPTION_SECRET"));
      if (embedKeys.length === 0) {
        return new Response(
          JSON.stringify({ error: "Embedding service unavailable." }),
          { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
      const embeddings = await generateEmbeddingBatch(texts as string[], embedKeys, "RETRIEVAL_DOCUMENT", 25);
      return new Response(
        JSON.stringify({ embeddings, embedError: lastEmbedError }),
        { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const inboundMessages = messages as InboundMessage[];
    let systemMsg = systemPrompt || (programme === "jamb" ? "You are a helpful JAMB/UTME subject tutor." : "You are a helpful assistant for JUPEB exam preparation.");
    if (programme === "jamb") systemMsg += "\n\nJAMB/UTME workspace active. Use only JAMB-tagged question references. A verified JAMB syllabus catalogue is indexed alongside the reviewed JAMB question bank; ground syllabus claims in retrieved syllabus context and past-question claims in retrieved JAMB questions. Do not invent past-question years, answer keys or official exam rules. When no JAMB source is retrieved, clearly state that you are using general subject knowledge. Never cite or use JUPEB question-bank content. Never append a \"From past questions\" section, citation list, or question-reference block to a reply — use a retrieved question only when it materially helps.";
    else systemMsg += "\n\nNever append a \"From past questions\" section, citation list, or question-reference block to a reply — use a retrieved question only when it materially helps.";
    let referencesEvent = "";
    let questionRefsEvent = "";

    const questionSearchQuery = buildQuestionRetrievalQuery(
      typeof retrievalQuery === "string" ? retrievalQuery : undefined,
      inboundMessages,
    );
    if (questionSearchQuery && !isWhiteboard) {
      // One embedding serves both retrieval legs (saves a duplicate Gemini
      // call per message). Embed + retrieval share ONE overall budget so a
      // slow embedding can never push time-to-first-byte past the deadline.
      const ragStartedAt = Date.now();
      const ragDeadline = ragStartedAt + RAG_TOTAL_BUDGET_MS;
      let queryEmbedding: number[] | null = suppliedEmbedding;
      if (!queryEmbedding) {
        const embedBudget = Math.min(RAG_EMBED_BUDGET_MS, Math.max(250, ragDeadline - Date.now()));
        const embedKeys = await resolveEmbedKeys(supabaseUrl, supabaseKey, Deno.env.get("KEY_ENCRYPTION_SECRET"));
        queryEmbedding = embedKeys.length > 0
          ? await embedQueryWithBudget(questionSearchQuery, embedKeys, embedBudget)
          : null;
      }
      const remainingRagMs = Math.max(250, ragDeadline - Date.now());
      const ragPromise: Promise<RagOutcome> = Promise.all([
        retrieveRelevantChunks(supabaseUrl, supabaseKey, questionSearchQuery, {
          subject: programme === "jamb"
            ? (subject ? (String(subject).startsWith("jamb:") ? String(subject) : "jamb:" + subject) : undefined)
            : subject || undefined,
          subjectPrefix: programme === "jamb" ? "jamb:" : undefined,
          maxChunks: programme === "jamb" ? 4 : 3,
          embedding: queryEmbedding,
        }),
        retrieveRelevantQuestions(supabaseUrl, supabaseKey, questionSearchQuery, {
          subject: subject || undefined,
          examProgramId: programme,
          maxQuestions: getRequestedQuestionCount(questionSearchQuery),
          embedding: queryEmbedding,
        }),
      ])
        .then(([chunks, questions]) => ({ chunks, questions }))
        .catch((err: unknown) => {
          console.error("[RAG] retrieval failed:", String(err).slice(0, 200));
          return { chunks: [] as RetrievedChunk[], questions: [] as RetrievedQuestion[] };
        });
      const outcome = await new Promise<RagOutcome>((resolve) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = (value: RagOutcome) => {
          if (settled) return;
          settled = true;
          if (timer !== undefined) clearTimeout(timer);
          resolve(value);
        };
        timer = setTimeout(() => {
          console.error(`[RAG] retrieval exceeded ${RAG_TOTAL_BUDGET_MS}ms — continuing without RAG`);
          finish({ chunks: [], questions: [] });
        }, remainingRagMs);
        void ragPromise.then(finish);
      });
      const rag = buildRAGContext(outcome.chunks);
      if (rag.promptBlock) {
        systemMsg += rag.promptBlock;
        referencesEvent = serializeReferencesEvent(rag.references);
      }
      const qrag = buildQuestionRAGContext(outcome.questions);
      if (qrag.promptBlock) {
        systemMsg += qrag.promptBlock;
        questionRefsEvent = serializeQuestionReferencesEvent(qrag.references);
      }
    }

    const chatMessages = inboundMessages.filter((m) => m.role !== "system").map((m) => {
      const attachments = [
        ...(m.attachment?.base64 ? [m.attachment] : []),
        ...(Array.isArray(m.attachments) ? m.attachments : []),
      ]
        .filter((attachment): attachment is InboundAttachment & { base64: string } => Boolean(attachment?.base64))
        .map((attachment) => ({
          base64: attachment.base64,
          mimeType: attachment.mimeType ?? "application/octet-stream",
          name: attachment.name ?? "attachment",
        }));
      return {
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content ?? "",
        ...(attachments.length ? { attachments } : {}),
      };
    });

    // Prepend the RAG reference events to successful answer payloads only
    // (streamed answer or non-stream fallback) — never to structured errors.
    const withReferenceEvents = (base: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> => {
      const reader = base.getReader();
      return new ReadableStream<Uint8Array>({
        async start(controller) {
          try {
            if (referencesEvent) controller.enqueue(encoder.encode(referencesEvent));
            if (questionRefsEvent) controller.enqueue(encoder.encode(questionRefsEvent));
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              controller.enqueue(value);
            }
            controller.close();
          } catch (err) {
            console.error("[chat-proxy] stream relay failed:", String(err).slice(0, 200));
            try {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "The tutor is taking a short breather. Please try again in a moment." })}\n\n`));
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            } catch {
              // Client already disconnected.
            }
          }
        },
        async cancel(reason) {
          try {
            await reader.cancel(reason);
          } catch {
            // Already closed.
          }
        },
      });
    };

    // Try streaming first (strict → throws on total election failure so we can
    // fall back). During Gemini capacity crunches the streaming endpoint can
    // 503 or hang while plain generateContent still answers — this keeps the
    // AI usable by delivering the whole answer as a single choices delta.
    // Both stages use bounded election deadlines so a worst-case fallback does
    // not stack two 30s elections on top of each other.
    let aiStream: ReadableStream<Uint8Array> | null = null;
    let fallbackText: string | null = null;
    let streamFailure = "";
    const nvidiaModel = isWhiteboard
      ? (Deno.env.get("NVIDIA_WHITEBOARD_MODEL") || WHITEBOARD_NVIDIA_MODEL)
      : undefined;
    try {
      aiStream = await aiChatStream(
        Deno.env,
        systemMsg,
        chatMessages,
        {
          temperature: 0.7,
          maxTokens: isWhiteboard ? WHITEBOARD_MAX_TOKENS : 8192,
          feature: isWhiteboard ? "whiteboard" : "chat-proxy",
          electionDeadlineMs: isWhiteboard ? WHITEBOARD_ELECTION_DEADLINE_MS : 15_000,
          ...(isWhiteboard ? {
            headersTimeoutMs: WHITEBOARD_HEADERS_TIMEOUT_MS,
            idleTimeoutMs: WHITEBOARD_STREAM_IDLE_TIMEOUT_MS,
          } : {}),
          ...(nvidiaModel ? { nvidiaModel } : {}),
        },
        true
      );
    } catch (err) {
      streamFailure = err instanceof Error ? err.message : String(err);
      console.warn("[chat-proxy] streaming election failed, trying non-streaming fallback:", streamFailure.slice(0, 300));
      try {
        fallbackText = await aiChatText(Deno.env, systemMsg, chatMessages, {
          temperature: 0.7,
          maxTokens: isWhiteboard ? WHITEBOARD_MAX_TOKENS : 8192,
          feature: isWhiteboard ? "whiteboard-fallback" : "chat-proxy-fallback",
          bypassBackoff: true,
          electionDeadlineMs: isWhiteboard ? WHITEBOARD_ELECTION_DEADLINE_MS : 12_000,
          ...(isWhiteboard ? { textTimeoutMs: WHITEBOARD_TEXT_TIMEOUT_MS } : {}),
          ...(nvidiaModel ? { nvidiaModel } : {}),
        });
        console.warn("[chat-proxy] non-streaming fallback succeeded");
      } catch (err2) {
        const textFailure = err2 instanceof Error ? err2.message : String(err2);
        const detail = `All AI providers unavailable (streaming: ${streamFailure}; non-streaming: ${textFailure})`;
        console.error(`[chat-proxy] ${detail.slice(0, 600)}`);
        const errStream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "The tutor is taking a short breather. Please try again in a moment." })}\n\n`));
            c.enqueue(encoder.encode("data: [DONE]\n\n"));
            c.close();
          },
        });
        return new Response(errStream, {
          headers: { ...SSE_HEADERS },
        });
      }
    }

    const base: ReadableStream<Uint8Array> = aiStream ?? new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: fallbackText ?? "" } }] })}\n\n`));
        c.enqueue(encoder.encode("data: [DONE]\n\n"));
        c.close();
      },
    });

    return new Response(withReferenceEvents(base), {
      headers: { ...SSE_HEADERS },
    });
  } catch (error) {
    console.error("chat-proxy error:", error);
    return new Response(
      JSON.stringify({ error: "Something went wrong on our side. Please try again." }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }
});
