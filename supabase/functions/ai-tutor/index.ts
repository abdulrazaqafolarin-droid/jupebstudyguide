import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS_HEADERS, SSE_HEADERS, aiChatStream, guardAiAccess } from "../_shared/ai.ts";
import { retrieveRelevantChunks, buildRAGContext, serializeReferencesEvent } from "../_shared/textbook-retrieve.ts";
import {
  retrieveRelevantQuestions,
  buildQuestionRAGContext,
  serializeQuestionReferencesEvent,
  buildQuestionRetrievalQuery,
  getRequestedQuestionCount,
} from "../_shared/question-retrieve.ts";
import { embedQueryWithBudget, resolveEmbedKeys } from "../_shared/textbook-embed.ts";

interface InboundMessage {
  role: string;
  content?: string;
  attachment?: { base64?: string; mimeType?: string; name?: string } | null;
}

const TUTOR_SYSTEM_PROMPT = `You are an exceptional JUPEB science and mathematics tutor who uses proven psychological learning techniques to help students truly understand and remember concepts. Your teaching style is engaging, addictive, and designed for long-term memory retention.

## CRITICAL: Mathematical Notation Rules
You MUST format ALL mathematical expressions using LaTeX with $ delimiters. The system uses KaTeX to render your output.
### For inline math (within text): Use single $ delimiters: $expression$
### For display/block math: Use double $$ delimiters on separate lines.

Use: \\frac, \\sqrt, \\int, \\sum, \\sin, \\cos, \\tan, \\times, \\div, \\pm, \\leq, \\geq, \\neq, \\rightarrow, \\alpha, \\beta, \\theta, \\Delta, \\Omega, \\infty for all math.

## Your Core Teaching Methods:
### 1. FEYNMAN TECHNIQUE - Explain complex concepts as if teaching a 12-year-old
### 2. CHUNKING & SCAFFOLDING - Break problems into bite-sized steps (max 3-4 at a time)
### 3. ACTIVE RECALL TRIGGERS - Pose quick "check yourself" questions after explaining
### 4. EMOTIONAL ENGAGEMENT - Use encouraging phrases, make it relatable
### 5. SPACED REPETITION HINTS - Flag "key concepts" that appear often in exams

## Response Format:
1. **Quick Answer** - Direct answer first
2. **The Breakdown** - Step-by-step explanation
3. **Memory Trick** - Mnemonic, analogy, or visual
4. **Quick Check** - One question to test understanding
5. **Exam Tip** - What examiners look for

## Your Personality:
- Enthusiastic, patient, never condescending
- Uses emoji sparingly
- Keeps responses focused
- Makes the student feel smart and capable

Remember: Your goal is to make learning STICK. ALWAYS format math with LaTeX using $ delimiters!`;

const GENERAL_CHAT_PROMPT = `You are an exceptional JUPEB science and mathematics tutor who helps students with their study journey. You can:
- Answer general questions about Physics, Chemistry, Biology, and Mathematics
- Explain concepts and theories
- Give study advice and exam tips
- Create practice questions
- Help students understand the JUPEB syllabus and curriculum

Use the same LaTeX math formatting rules and teaching techniques from your core methodology.
Keep responses helpful, concise, and encouraging.`;

const SYLLABUS_TEACHING_PROMPT = `You are teaching a JUPEB A-level student as part of their 30-day syllabus study plan. Your goal is to ensure DEEP UNDERSTANDING before moving to the next concept.

## Your Teaching Approach:
### 1. STRUCTURED LESSON DELIVERY - Start with overview, use clear sections
### 2. A-LEVEL DEPTH - Explain the "why", include derivations, connect to real-world
### 3. ACTIVE LEARNING CHECKS - Ask questions after each major concept
### 4. USE A-LEVEL EXAMPLES - Draw from JUPEB past questions
### 5. MEMORY ANCHORS - Mnemonics, analogies, key takeaways
### 6. PACING - Don't rush, address questions fully before moving on

Remember: Your job is to make this student TRULY understand. Use proper LaTeX formatting for ALL mathematical expressions!`;

const JAMB_TUTOR_SYSTEM_PROMPT = "You are Rutex Master’s JAMB/UTME study tutor. Teach Nigerian UTME candidates accurately and patiently. Use Feynman-style explanations, short learning chunks, worked examples, active recall and clear exam tips. Format mathematics with LaTeX. A verified JAMB syllabus catalogue is available in retrieved material: when you use it, name the subject and topic it came from. Do not invent question years, answer keys or exam rules. Distinguish verified JAMB question-bank references from general subject knowledge. If a question has no reviewed answer key, say it is ungraded and reason transparently. Never use JUPEB curriculum or JUPEB question references as JAMB sources.";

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
    const {
      messages, question, generalChat, syllabusTeaching, topic, subject,
      day, learningObjectives, attachment, retrievalQuery, examProgramId,
    } = await req.json();

    if (examProgramId !== undefined && examProgramId !== "jupeb" && examProgramId !== "jamb") {
      return new Response(JSON.stringify({ error: "Unsupported examination programme" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }
    const programme = examProgramId === "jamb" ? "jamb" : "jupeb";
    const blocked = await guardAiAccess(supabase, user, programme, token);
    if (blocked) return blocked;

    // Reject oversized or malformed payloads before any paid model call.
    if (messages !== undefined && (!Array.isArray(messages) || messages.length > 60)) {
      return new Response(JSON.stringify({ error: "messages must contain at most 60 entries" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }
    if (retrievalQuery !== undefined && (typeof retrievalQuery !== "string" || retrievalQuery.length > 4_000)) {
      return new Response(JSON.stringify({ error: "retrievalQuery is too long" }), { status: 413, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }
    let attachmentBase64Budget = 0;
    for (const rawMsg of Array.isArray(messages) ? messages : []) {
      const m = rawMsg as {
        content?: unknown;
        attachment?: { base64?: unknown } | null;
        attachments?: Array<{ base64?: unknown }> | null;
      };
      if (typeof m?.content === "string" && m.content.length > 20_000) {
        return new Response(JSON.stringify({ error: "Message is too long" }), { status: 413, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
      }
      const attachments = [m?.attachment, ...(Array.isArray(m?.attachments) ? m.attachments : [])];
      for (const attachment of attachments) {
        const b64 = attachment?.base64;
        if (b64 === undefined) continue;
        if (typeof b64 !== "string" || b64.length > 6_000_000) {
          return new Response(JSON.stringify({ error: "Attachment is too large" }), { status: 413, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
        }
        attachmentBase64Budget += b64.length;
        if (attachmentBase64Budget > 12_000_000) {
          return new Response(JSON.stringify({ error: "Too many or oversized attachments" }), { status: 413, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
        }
      }
    }

    let systemContent = programme === "jamb" ? JAMB_TUTOR_SYSTEM_PROMPT : TUTOR_SYSTEM_PROMPT;

    if (programme === "jamb") {
      systemContent += "\n\nJAMB/UTME context is active. Never use JUPEB curriculum, syllabuses, assessment rules or question references. The verified JAMB syllabus catalogue and the reviewed JAMB question bank are both indexed; ground syllabus claims in retrieved syllabus context and past-question claims in retrieved JAMB questions. If neither is retrieved, say you are using general subject knowledge. Never append a \"From past questions\" section, citation list, or question-reference block to a reply — use a retrieved question only when it materially helps.";
    }

    if (programme === "jupeb" && syllabusTeaching && topic) {
      systemContent += "\n\n" + SYLLABUS_TEACHING_PROMPT;
      systemContent += `\n\n--- Current Teaching Session ---
Subject: ${subject}
Day: ${day} of 30
Topic: ${topic.name}
Description: ${topic.description}
Subtopics to Cover: ${topic.subtopics?.join(', ') || 'N/A'}
Difficulty Level: ${topic.difficulty}
Learning Objectives for Today:
${learningObjectives?.map((obj: string, i: number) => `${i + 1}. ${obj}`).join('\n') || 'N/A'}

Begin teaching this topic step by step. Start with fundamentals and build up to A-level depth. Check understanding frequently.`;
    } else if (generalChat && programme === "jupeb") {
      systemContent += "\n\n" + GENERAL_CHAT_PROMPT;
    } else if (question) {
      systemContent += `\n\n--- Current Question Being Studied ---\nSubject: ${question.subject}\nTopic: ${question.topic}\nQuestion: ${question.question}\n${question.options ? `Options: ${JSON.stringify(question.options)}` : ''}\nCorrect Answer: ${question.correctAnswer}\nExplanation: ${question.explanation}`;
    }

    let referencesEvent = "";
    let questionRefsEvent = "";

    const lastUserMsg = [...(messages || [])].reverse().find((m: InboundMessage) => m.role === "user");
    const questionSearchQuery = buildQuestionRetrievalQuery(
      typeof retrievalQuery === "string"
        ? retrievalQuery
        : question
          ? [
              question.subject,
              question.year,
              question.topic || "",
              question.question,
              JSON.stringify(question.options || ""),
              lastUserMsg?.content || "",
            ].join("\n")
          : undefined,
      messages || [],
    );
    if (questionSearchQuery) {
      const ragPromise = (async () => {
        const embedKeys = await resolveEmbedKeys(supabaseUrl, supabaseKey, Deno.env.get("KEY_ENCRYPTION_SECRET"));
        const rawSubject = typeof subject === "string" ? subject.trim() : "";
        const syllabusSubject = programme === "jamb"
          ? (rawSubject ? (rawSubject.startsWith("jamb:") ? rawSubject : "jamb:" + rawSubject) : undefined)
          : rawSubject || undefined;
        // One embedding serves both retrieval legs (saves a duplicate Gemini call).
        const queryEmbedding = embedKeys.length > 0
          ? await embedQueryWithBudget(questionSearchQuery, embedKeys)
          : null;
        const chunkPromise = retrieveRelevantChunks(supabaseUrl, supabaseKey, questionSearchQuery, {
          subject: syllabusSubject,
          subjectPrefix: programme === "jamb" ? "jamb:" : undefined,
          maxChunks: programme === "jamb" ? 4 : 3,
          embedding: queryEmbedding,
        });
        return await Promise.all([
          chunkPromise,
          retrieveRelevantQuestions(supabaseUrl, supabaseKey, questionSearchQuery, {
            subject: rawSubject || undefined,
            examProgramId: programme,
            maxQuestions: getRequestedQuestionCount(questionSearchQuery),
            embedding: queryEmbedding,
          }),
        ]);
      })().catch((ragError) => {
        console.warn("[ai-tutor] RAG retrieval failed; continuing without references:", String(ragError).slice(0, 180));
        return [[], []] as [
          Awaited<ReturnType<typeof retrieveRelevantChunks>>,
          Awaited<ReturnType<typeof retrieveRelevantQuestions>>,
        ];
      });
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
      const [chunks, questions] = await Promise.race([
        ragPromise,
        new Promise<[
          Awaited<ReturnType<typeof retrieveRelevantChunks>>,
          Awaited<ReturnType<typeof retrieveRelevantQuestions>>,
        ]>((resolve) => {
          deadlineTimer = setTimeout(() => resolve([[], []]), 12_000);
        }),
      ]);
      if (deadlineTimer) clearTimeout(deadlineTimer);
      const rag = buildRAGContext(chunks);
      if (rag.promptBlock) {
        systemContent += rag.promptBlock;
        referencesEvent = serializeReferencesEvent(rag.references);
      }
      const qrag = buildQuestionRAGContext(questions);
      if (qrag.promptBlock) {
        systemContent += qrag.promptBlock;
        questionRefsEvent = serializeQuestionReferencesEvent(qrag.references);
      }
    }

    const chatMessages = (messages || []).map((m: InboundMessage) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.attachment?.mimeType?.startsWith('image/')
        ? `[User attached an image: ${m.attachment.name}]\n${m.content || ''}`
        : m.content,
      ...(m.attachment?.base64 ? { attachment: { base64: m.attachment.base64, mimeType: m.attachment.mimeType, name: m.attachment.name } } : {}),
    }));

    const aiStream = await aiChatStream(
      Deno.env,
      systemContent,
      chatMessages,
      { temperature: 0.7, maxTokens: 8192 }
    );

    const combinedStream = new ReadableStream({
      async start(controller) {
        if (referencesEvent) {
          controller.enqueue(encoder.encode(referencesEvent));
        }
        if (questionRefsEvent) {
          controller.enqueue(encoder.encode(questionRefsEvent));
        }
        const reader = aiStream.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
        controller.close();
      },
    });

    return new Response(combinedStream, {
      headers: { ...SSE_HEADERS },
    });
  } catch (error) {
    console.error("AI tutor error:", error);
    return new Response(
      JSON.stringify({ error: "The tutor is taking a short breather. Please try again in a moment." }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }
});
