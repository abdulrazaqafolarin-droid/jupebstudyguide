import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS_HEADERS, aiChatJSON, guardAiAccess } from "../_shared/ai.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  try {
    const { fileBase64, mimeType, documentName, subject, documentText, examProgramId } = await req.json();
    const programme = examProgramId === undefined ? 'jupeb' : examProgramId;
    if (programme !== 'jupeb' && programme !== 'jamb') {
      return new Response(JSON.stringify({ error: 'Unsupported examination programme' }), { status: 400, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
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
    const userId = user.id;

    if (!documentName || !subject) {
      return new Response(
        JSON.stringify({ error: "Missing required fields: documentName, subject" }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    // Bound document inputs before sending them to the extraction model.
    if (typeof documentName !== "string" || documentName.length > 240 || typeof subject !== "string" || subject.length > 160) {
      return new Response(
        JSON.stringify({ error: "Document name or subject is too long." }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }
    if (fileBase64 !== undefined && (typeof fileBase64 !== "string" || fileBase64.length > 9_000_000)) {
      return new Response(
        JSON.stringify({ error: "That file is too large to process here." }),
        { status: 413, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }
    if (documentText !== undefined && (typeof documentText !== "string" || documentText.length > 300_000)) {
      return new Response(
        JSON.stringify({ error: "That document is too long to process here." }),
        { status: 413, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    if (fileBase64 && mimeType?.startsWith("image/")) {
      // Image documents need OCR/vision. Keep the capability note in the
      // logs, not in the student's toast.
      console.warn("[parse-document] image upload received; text documents are required");
      return new Response(
        JSON.stringify({
          error: "Image parsing isn't available right now. Please upload a PDF or text file, or type the text instead.",
        }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    if (!documentText) {
      return new Response(
        JSON.stringify({ error: "No document text provided. Please upload a PDF or text file." }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const blocked = await guardAiAccess(supabase, user, programme, token);
    if (blocked) return blocked;

    const systemPrompt = `You are an expert at extracting exam questions from documents. Parse the provided content and extract ALL questions with their answers and explanations.

For each question, extract:
1. The question text (clean up OCR artifacts, fix formatting)
2. For MCQ: Extract all options (A, B, C, D, E) with their text
3. The correct answer - SOLVE the question if answer not provided
4. A detailed explanation using Feynman technique
5. The topic/chapter if identifiable
6. The year if mentioned
7. Difficulty level (easy, medium, hard)

IMPORTANT FORMATTING RULES:
- Use LaTeX for ALL mathematical expressions: \\frac{a}{b}, \\sqrt{x}, \\int, \\sum, etc.
- For chemistry: H_2O, Fe^{3+}
- Clean up OCR artifacts
- If correct answer is not shown, SOLVE the question yourself

Return a JSON object with this exact format:
{
  "questions": [
    {
      "question": "question text with $LaTeX$ math",
      "type": "mcq or essay",
      "options": [{"label": "A", "text": "option text"}],
      "correctAnswer": "A or full answer for essay",
      "explanation": "detailed explanation",
      "topic": "topic name",
      "year": 2020,
      "difficulty": "easy | medium | hard"
    }
  ]
}`;

    const userMessage = `Document name: ${documentName}\nSubject: ${subject}\n\nDocument content:\n${documentText}`;

    interface ParsedQuestion {
      year?: number;
      topic?: string;
      question: string;
      type?: string;
      options?: unknown;
      correctAnswer?: string;
      explanation?: string;
      difficulty?: string;
    }

    const result = (await aiChatJSON(
      Deno.env,
      systemPrompt,
      [{ role: "user", content: userMessage }],
      {
        model: "llama-3.3-70b-versatile",
        temperature: 0.1,
        maxTokens: 8192,
        feature: "parse-document",
        task: "document_parse",
        electionDeadlineMs: 60_000,
      }
    )) as { questions?: ParsedQuestion[] };

    if (!result || !Array.isArray(result.questions)) {
      return new Response(
        JSON.stringify({ error: "No questions found in the document" }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    // Bound what a hostile or hallucinating document can write: cap the
    // number of questions and every text field before inserting.
    const MAX_QUESTIONS = 150;
    const clampText = (value: unknown, max: number): string | null => {
      if (typeof value !== "string") return null;
      const trimmed = value.trim();
      return trimmed ? trimmed.slice(0, max) : null;
    };
    const clampOptions = (options: unknown): unknown => {
      if (!Array.isArray(options)) return null;
      return options.slice(0, 8).map((option) => {
        if (!option || typeof option !== "object") return null;
        const opt = option as { label?: unknown; text?: unknown };
        return {
          label: clampText(opt.label, 8) || "",
          text: clampText(opt.text, 2_000) || "",
        };
      }).filter(Boolean);
    };
    const questionsToInsert = result.questions
      .slice(0, MAX_QUESTIONS)
      .map((q: ParsedQuestion) => {
        const questionText = clampText(q?.question, 8_000);
        if (!questionText) return null;
        const rawYear = q?.year;
        const year = typeof rawYear === "number" && Number.isInteger(rawYear) && rawYear >= 1950 && rawYear <= 2100
          ? rawYear
          : null;
        const difficulty = clampText(q?.difficulty, 10);
        return {
          document_name: documentName,
          subject: subject,
          year,
          topic: clampText(q?.topic, 200),
          question: questionText,
          question_type: clampText(q?.type, 10) || "mcq",
          options: clampOptions(q?.options),
          correct_answer: clampText(q?.correctAnswer, 2_000),
          explanation: clampText(q?.explanation, 6_000),
          difficulty: difficulty && ["easy", "medium", "hard"].includes(difficulty.toLowerCase())
            ? difficulty.toLowerCase()
            : "medium",
          user_id: userId,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    if (questionsToInsert.length === 0) {
      return new Response(
        JSON.stringify({ error: "No questions found in the document" }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const insertRes = await fetch(`${supabaseUrl}/rest/v1/custom_questions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Prefer: "return=representation",
      },
      body: JSON.stringify(questionsToInsert),
    });

    if (!insertRes.ok) {
      const errText = await insertRes.text().catch(() => "unknown");
      console.error("Insert error:", errText.slice(0, 200));
      return new Response(
        JSON.stringify({ error: "We couldn't save the questions. Please try again." }),
        { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const insertData = await insertRes.json();

    return new Response(
      JSON.stringify({
        success: true,
        questionsCount: insertData.length,
        questions: insertData
      }),
      { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );

  } catch (error) {
    console.error("Parse document error:", error);
    return new Response(
      JSON.stringify({ error: "We couldn't process that document. Please check the file and try again." }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }
});
