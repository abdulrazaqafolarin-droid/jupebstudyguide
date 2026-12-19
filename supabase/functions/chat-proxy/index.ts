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
import { embedQueryWithBudget, generateEmbedding, generateEmbeddings, resolveEmbedKeys, lastEmbedError } from "../_shared/textbook-embed.ts";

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

const RAG_DEADLINE_MS = 12_000;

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
    const { action, systemPrompt, messages, text, texts, subject, retrievalQuery, examProgramId, queryEmbedding: clientEmbedding } = await req.json();
    if (examProgramId !== undefined && examProgramId !== "jupeb" && examProgramId !== "jamb") {
      return new Response(JSON.stringify({ error: "Unsupported examination programme" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }
    const programme = examProgramId === "jamb" ? "jamb" : "jupeb";
    const blocked = await guardAiAccess(supabase, user, programme, token);
    if (blocked) return blocked;

    // Single embedding (client use). Vault keys first, env fallback.
    if (action === "embed") {
      if (typeof text !== "string" || text.length === 0 || text.length > MAX_EMBED_TEXT_CHARS) {
        return jsonError(`text must be 1-${MAX_EMBED_TEXT_CHARS} characters`);
      }
      const embedKeys = await resolveEmbedKeys(supabaseUrl, supabaseKey, Deno.env.get("KEY_ENCRYPTION_SECRET"));
      if (embedKeys.length === 0) {
        return new Response(
          JSON.stringify({ embedding: [], error: "Search is temporarily unavailable. Please try again." }),
          { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
      const embedding = await generateEmbedding(text || "", embedKeys, "RETRIEVAL_QUERY");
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

    // Admin-only batch embeddings for backfilling the question-bank index.
    // Body: { action: "embed-batch", texts: string[] } (max 25 per call).
    if (action === "embed-batch") {
      const { data: profile } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("user_id", user.id)
        .single();
      if (!profile?.is_admin) {
        return new Response(
          JSON.stringify({ error: "Admin only" }),
          { status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
      if (!Array.isArray(texts) || texts.length === 0 || texts.length > 25) {
        return jsonError("texts must be an array of 1-25 strings");
      }
      if (texts.some((t: unknown) => typeof t !== "string" || t.length === 0 || t.length > MAX_EMBED_TEXT_CHARS)) {
        return jsonError(`each text must be 1-${MAX_EMBED_TEXT_CHARS} characters`);
      }
      const embedKeys = await resolveEmbedKeys(supabaseUrl, supabaseKey, Deno.env.get("KEY_ENCRYPTION_SECRET"));
      if (embedKeys.length === 0) {
        return new Response(
          JSON.stringify({ error: "Embedding service unavailable." }),
          { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
        );
      }
      const embeddings = await generateEmbeddings(texts, embedKeys, "RETRIEVAL_DOCUMENT");
      return new Response(
        JSON.stringify({ embeddings, embedError: lastEmbedError }),
        { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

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
    const suppliedEmbedding = Array.isArray(clientEmbedding)
      && clientEmbedding.length === 768
      && clientEmbedding.every((v: unknown) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 10)
      ? (clientEmbedding as number[])
      : null;

    let systemMsg = systemPrompt || (programme === "jamb" ? "You are a helpful JAMB/UTME subject tutor." : "You are a helpful assistant for JUPEB exam preparation.");
    if (programme === "jamb") systemMsg += "\n\nJAMB/UTME workspace active. Use only JAMB-tagged question references. A verified JAMB syllabus catalogue is indexed alongside the reviewed JAMB question bank; ground syllabus claims in retrieved syllabus context and past-question claims in retrieved JAMB questions. Do not invent past-question years, answer keys or official exam rules. When no JAMB source is retrieved, clearly state that you are using general subject knowledge. Never cite or use JUPEB question-bank content. Never append a \"From past questions\" section, citation list, or question-reference block to a reply — use a retrieved question only when it materially helps.";
    else systemMsg += "\n\nNever append a \"From past questions\" section, citation list, or question-reference block to a reply — use a retrieved question only when it materially helps.";
    let referencesEvent = "";
    let questionRefsEvent = "";

    const questionSearchQuery = buildQuestionRetrievalQuery(
      typeof retrievalQuery === "string" ? retrievalQuery : undefined,
      messages as InboundMessage[],
    );
    if (questionSearchQuery) {
      // One embedding serves both retrieval legs (saves a duplicate Gemini
      // call per message) with a hard 6.5s budget inside a hard 12s RAG deadline.
      // Prefer the browser-computed embedding; only call Gemini when absent.
      let queryEmbedding: number[] | null = suppliedEmbedding;
      if (!queryEmbedding) {
        const embedKeys = await resolveEmbedKeys(supabaseUrl, supabaseKey, Deno.env.get("KEY_ENCRYPTION_SECRET"));
        queryEmbedding = embedKeys.length > 0
          ? await embedQueryWithBudget(questionSearchQuery, embedKeys)
          : null;
      }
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
      const outcome = await Promise.race([
        ragPromise,
        new Promise<RagOutcome>((resolve) => {
          const timer = setTimeout(() => {
            console.error(`[RAG] retrieval exceeded ${RAG_DEADLINE_MS}ms — continuing without RAG`);
            resolve({ chunks: [], questions: [] });
          }, RAG_DEADLINE_MS);
          void ragPromise.then(() => clearTimeout(timer));
        }),
      ]);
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

    const chatMessages = (messages || []).filter((m: InboundMessage) => m.role !== "system").map((m: InboundMessage) => {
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

    // Prepend the RAG reference events to whichever payload stream we end up
    // sending (streamed answer, non-stream fallback, or structured error).
    const withReferenceEvents = (base: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> =>
      new ReadableStream({
        async start(controller) {
          if (referencesEvent) {
            controller.enqueue(encoder.encode(referencesEvent));
          }
          if (questionRefsEvent) {
            controller.enqueue(encoder.encode(questionRefsEvent));
          }
          const reader = base.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
          controller.close();
        },
      });

    // Try streaming first (strict → throws on total election failure so we can
    // fall back). During Gemini capacity crunches the streaming endpoint can
    // 503 or hang while plain generateContent still answers — this keeps the
    // AI usable by delivering the whole answer as a single choices delta.
    let aiStream: ReadableStream<Uint8Array> | null = null;
    let fallbackText: string | null = null;
    let streamFailure = "";
    try {
      aiStream = await aiChatStream(
        Deno.env,
        systemMsg,
        chatMessages,
        { temperature: 0.7, maxTokens: 8192 },
        true
      );
    } catch (err) {
      streamFailure = err instanceof Error ? err.message : String(err);
      console.warn("[chat-proxy] streaming election failed, trying non-streaming fallback:", streamFailure.slice(0, 300));
      try {
        fallbackText = await aiChatText(Deno.env, systemMsg, chatMessages, { temperature: 0.7, maxTokens: 8192, bypassBackoff: true });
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
        return new Response(withReferenceEvents(errStream), {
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
