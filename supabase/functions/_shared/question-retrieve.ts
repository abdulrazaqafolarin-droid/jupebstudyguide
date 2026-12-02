import { generateEmbedding } from "./textbook-embed.ts";

export interface RetrievedQuestion {
  question_id: string;
  exam_program_id?: "jupeb" | "jamb";
  subject: string;
  year: number;
  category: string;
  question: string;
  options: unknown;
  correct_answer: string | null;
  explanation: string | null;
  similarity: number;
}

export interface QuestionReference {
  kind: "question";
  number: number;
  question_id: string;
  exam_program_id: "jupeb" | "jamb";
  subject: string;
  year: number;
  category: string;
  similarity: number;
}

export interface RetrieveQuestionsOptions {
  subject?: string;
  examProgramId?: "jupeb" | "jamb";
  year?: number;
  category?: string;
  maxQuestions?: number;
  similarityThreshold?: number;
  /** Resolved Gemini key(s) — vault first. Falls back to env when omitted. */
  embedKey?: string | string[];
}

export interface QuestionChatMessage {
  role: string;
  content?: string | null;
}

/** Expand on-demand retrieval when the student explicitly requests a question set. */
export function getRequestedQuestionCount(query: string, defaultCount = 6): number {
  const clean = query.trim().toLowerCase();
  const explicitCount = clean.match(/\b(\d{1,2})\s+(?:(?:[a-z][a-z.'-]*|20[0-2]\d)\s+){0,6}questions?\b/);
  if (explicitCount) {
    return Math.min(Math.max(Number(explicitCount[1]), 1), 12);
  }
  if (/\b(?:all|every|complete list|full set)\b/.test(clean) &&
      /\b(?:questions?|question bank|objective|theory|practical)\b/.test(clean)) {
    return 12;
  }
  return Math.min(Math.max(defaultCount, 1), 12);
}

/** Preserve the current question for short follow-ups such as "why?" or "explain it". */
export function buildQuestionRetrievalQuery(
  explicitQuery: string | null | undefined,
  messages: QuestionChatMessage[] = [],
): string {
  const explicit = explicitQuery?.trim();
  if (explicit) return explicit.slice(0, 4000);

  const userMessages = messages
    .filter((message) => message.role === "user" && typeof message.content === "string" && message.content.trim())
    .slice(-3)
    .map((message) => message.content!.trim());

  const latest = userMessages[userMessages.length - 1] || "";
  const previous = userMessages[userMessages.length - 2] || "";
  if (latest.length <= 100 && previous) {
    return `Previous study question or topic: ${previous.slice(0, 1200)}\nStudent follow-up: ${latest.slice(0, 500)}`.slice(0, 2000);
  }
  return latest.slice(0, 2000);
}

/** Canonical document text used by both indexing and retrieval embeddings. */
export function formatQuestionForEmbedding(q: {
  subject: string;
  year: number | string;
  category: string;
  question: string;
  exam_program_id?: "jupeb" | "jamb";
  options?: unknown;
  correct_answer?: string | null;
  explanation?: string | null;
}): string {
  // Keep this byte-for-byte compatible with the original live question
  // embedding format so old vectors and newly indexed vectors are comparable.
  // Metadata/IDs are indexed separately by the PostgreSQL full-text document.
  const lines = [
    `${q.subject} (${q.year} ${q.category})`,
    `Q: ${q.question || ""}`,
  ];
  if (q.options) lines.push(`Options: ${JSON.stringify(q.options)}`);
  if (q.correct_answer) lines.push(`Answer: ${q.correct_answer}`);
  if (q.explanation) lines.push(`Explanation: ${q.explanation}`);
  // Keep existing JUPEB embedding bytes compatible. JAMB documents carry an
  // explicit programme prefix so cross-programme vectors remain distinguishable.
  if (q.exam_program_id === "jamb") lines.unshift("JAMB UTME past question");
  return lines.join("\n");
}

export function detectQuestionFilters(query: string, subject?: string, year?: number, category?: string) {
  const lower = query.toLowerCase();
  const subjectPatterns: ReadonlyArray<readonly [string, RegExp]> = [
    ["literature_in_english", /\bliterature(?:\s+in\s+english)?\b/],
    ["use_of_english", /\b(?:use\s+of\s+english|english\s+language|english)\b/],
    ["mathematics", /\b(?:mathematics|maths|math)\b/],
    ["physics", /\bphysics\b/],
    ["chemistry", /\bchemistry\b/],
    ["biology", /\bbiology\b/],
    ["agricultural_science", /\b(?:agricultural\s+science|agriculture|agric)\b/],
    ["geography", /\bgeography\b/],
    ["economics", /\beconomics\b/],
    ["commerce", /\bcommerce\b/],
    ["accounts", /\b(?:principles\s+of\s+accounts|accounts|accounting)\b/],
    ["government", /\bgovernment\b/],
    ["history", /\bhistory\b/],
    ["crk", /\b(?:crk|christian\s+religious\s+knowledge)\b/],
    ["irk", /\b(?:irk|islamic\s+religious\s+knowledge)\b/],
    ["fine_arts", /\b(?:fine\s+arts|fine\s+art)\b/],
    ["music", /\bmusic\b/],
    ["french", /\bfrench\b/],
    ["yoruba", /\byoruba\b/],
    ["igbo", /\bigbo\b/],
    ["hausa", /\bhausa\b/],
    ["arabic", /\barabic\b/],
    ["home_economics", /\bhome\s+economics\b/],
    ["computer_studies", /\b(?:computer\s+studies|computer\s+science|computing)\b/],
    ["physical_education", /\b(?:physical\s+education|p\.?\s?e\.?)\b/],
  ];
  const foundSubjects = subjectPatterns
    .filter(([, pattern]) => pattern.test(lower))
    .map(([name]) => name);
  const yearMatch = lower.match(/\b(19[7-9]\d|20[0-2]\d)\b/);
  const foundCategory = /\bpractical\b/.test(lower)
    ? "practical"
    : /\b(?:theory|essay)\b/.test(lower)
      ? "theory"
      : /\b(?:objective|mcq|multiple.choice)\b/.test(lower)
        ? "objective"
        : undefined;

  return {
    subject: subject || (foundSubjects.length === 1 ? foundSubjects[0] : undefined),
    year: year ?? (yearMatch ? Number(yearMatch[1]) : undefined),
    category: category || foundCategory,
  };
}

type RankedQuestion = {
  question: RetrievedQuestion;
  score: number;
};

export function mergeQuestionMatches(
  vectorRows: RetrievedQuestion[],
  textRows: RetrievedQuestion[],
  maxQuestions: number,
): RetrievedQuestion[] {
  const ranked = new Map<string, RankedQuestion>();
  const add = (rows: RetrievedQuestion[]) => {
    rows.forEach((question, index) => {
      const key = question.question_id;
      const current = ranked.get(key);
      const score = 1 / (60 + index + 1);
      if (current) {
        current.score += score;
        if (question.similarity > current.question.similarity) current.question = question;
      } else {
        ranked.set(key, { question, score });
      }
    });
  };

  add(vectorRows);
  add(textRows);
  return [...ranked.values()]
    .sort((a, b) => b.score - a.score || b.question.similarity - a.question.similarity)
    .slice(0, Math.max(1, maxQuestions))
    .map((entry) => entry.question);
}

async function callQuestionRpc(
  supabaseUrl: string,
  supabaseKey: string,
  rpc: string,
  body: Record<string, unknown>,
): Promise<RetrievedQuestion[]> {
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${rpc}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(7_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "unknown");
      console.warn(`[QRetrieve] ${rpc} failed (${res.status}): ${errText.slice(0, 180)}`);
      return [];
    }
    const data = await res.json();
    return Array.isArray(data) ? data as RetrievedQuestion[] : [];
  } catch (err) {
    console.warn(`[QRetrieve] ${rpc} request failed: ${String(err).slice(0, 160)}`);
    return [];
  }
}

async function embeddingWithinBudget(
  query: string,
  apiKey: string | string[] | undefined,
  budgetMs = 6_500,
): Promise<number[] | null> {
  const embeddingPromise = generateEmbedding(query, apiKey, "RETRIEVAL_QUERY")
    .catch((err) => {
      console.warn("[QRetrieve] query embedding unavailable:", String(err).slice(0, 160));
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

/**
 * Hybrid RAG: vector similarity finds semantic matches while Postgres full-text
 * search catches exact wording, option phrases, years and question identifiers.
 * Either source can return useful questions when the other is unavailable.
 */
export async function retrieveRelevantQuestions(
  supabaseUrl: string,
  supabaseKey: string,
  query: string,
  options: RetrieveQuestionsOptions = {},
): Promise<RetrievedQuestion[]> {
  const cleanQuery = query.trim().slice(0, 2000);
  if (!cleanQuery) return [];

  const maxQuestions = Math.min(Math.max(options.maxQuestions ?? 6, 1), 12);
  const candidateCount = Math.min(Math.max(maxQuestions * 3, 8), 24);
  const threshold = options.similarityThreshold ?? 0.35;
  const filters = detectQuestionFilters(cleanQuery, options.subject, options.year, options.category);

  const lexicalPromise = callQuestionRpc(supabaseUrl, supabaseKey, "match_study_questions_text", {
    query_text: cleanQuery,
    match_count: candidateCount,
    filter_exam_program: options.examProgramId ?? "jupeb",
    filter_subject: filters.subject || null,
    filter_year: filters.year || null,
    filter_category: filters.category || null,
  });

  const embedding = await embeddingWithinBudget(cleanQuery, options.embedKey);
  const vectorPromise = embedding
    ? callQuestionRpc(supabaseUrl, supabaseKey, "match_study_questions", {
        query_embedding: `[${embedding.join(",")}]`,
        match_threshold: threshold,
        match_count: candidateCount,
        filter_exam_program: options.examProgramId ?? "jupeb",
        filter_subject: filters.subject || null,
        filter_year: filters.year || null,
        filter_category: filters.category || null,
      })
    : Promise.resolve([] as RetrievedQuestion[]);

  const [lexicalRows, vectorRows] = await Promise.all([lexicalPromise, vectorPromise]);
  // Keep explicit year/category/subject requests tight across both retrieval wires.
  const filteredVectorRows = vectorRows.filter((question) =>
    (question.exam_program_id === (options.examProgramId ?? "jupeb")) &&
    (!filters.subject || question.subject === filters.subject) &&
    (!filters.year || question.year === filters.year) &&
    (!filters.category || question.category === filters.category)
  );
  return mergeQuestionMatches(filteredVectorRows, lexicalRows, maxQuestions);
}

function formatOptions(options: unknown): string {
  if (!options) return "";
  try {
    if (Array.isArray(options)) {
      return options
        .map((o) => {
          if (typeof o === "string") return o;
          if (o && typeof o === "object") {
            const rec = o as Record<string, unknown>;
            const label = String(rec.label ?? rec.key ?? rec.id ?? "").trim();
            const text = String(rec.text ?? rec.value ?? rec.option ?? "").trim();
            return label ? `${label}) ${text}` : text;
          }
          return String(o);
        })
        .filter(Boolean)
        .join(" | ");
    }
    if (typeof options === "object") {
      return Object.entries(options as Record<string, unknown>)
        .map(([k, v]) => `${k}) ${v}`)
        .join(" | ");
    }
    return String(options);
  } catch {
    return "";
  }
}

export function buildQuestionRAGContext(questions: RetrievedQuestion[]): {
  promptBlock: string;
  references: QuestionReference[];
} {
  if (questions.length === 0) return { promptBlock: "", references: [] };

  const references: QuestionReference[] = questions.map((q, i) => ({
    kind: "question",
    number: i + 1,
    question_id: q.question_id,
    exam_program_id: q.exam_program_id ?? "jupeb",
    subject: q.subject,
    year: q.year,
    category: q.category,
    similarity: q.similarity,
  }));

  const cap = (s: string | null, n: number): string =>
    !s ? "" : s.length > n ? s.slice(0, n) + "…" : s;

  const sections = questions.map((q, i) => {
    const label = `${q.year} ${q.subject} (${q.category})`;
    const parts = [
      `[Q${i + 1}] (${label})`,
      `Question: ${cap(q.question, 800)}`,
    ];
    const opts = formatOptions(q.options);
    if (opts) parts.push(`Options: ${cap(opts, 700)}`);
    if (q.correct_answer) parts.push(`Correct answer: ${cap(q.correct_answer, 250)}`);
    if (q.explanation) parts.push(`Explanation: ${cap(q.explanation, 900)}`);
    return parts.join("\n");
  });

  const program = questions[0]?.exam_program_id ?? "jupeb";
  const programLabel = program === "jamb" ? "JAMB/UTME" : "JUPEB";
  const promptBlock = `

=== RETRIEVED QUESTIONS FROM THE LIVE ${programLabel} QUESTION BANK ===
${sections.join("\n\n")}

=== HOW TO USE THESE REFERENCES ===
- These records are retrieved only from the active ${programLabel} question bank. Do not describe them as belonging to another programme.
- Prefer the selected/current question when one is supplied. Use these related questions as additional past-question examples.
- Cite the exact year, subject and category using [Q1], [Q2], etc. Do not invent a year or claim an unrelated result is an exact match.
- Restate the relevant question before solving it. Explain the reasoning step by step.
- Explain marking points only when those details are present.
- For objective questions, explain only a reviewed correct option and why likely alternatives are wrong.
- At most 12 question records are retrieved in one reply. If the student asks for the entire bank or more than 12 records, be transparent that this answer shows the strongest retrieved batch and invite them to request the next batch or narrow by subject/year/category.
- If retrieval returns no relevant match, say so briefly and teach from reliable subject knowledge without fabricating a source.
`;

  return { promptBlock, references };
}

export function serializeQuestionReferencesEvent(references: QuestionReference[]): string {
  return `data: ${JSON.stringify({ type: "question-references", references })}\n\n`;
}
