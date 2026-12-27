import type { VaultProvider } from "./keyVault.ts";

/**
 * Task-aware AI routing policy and curated model capability registry.
 *
 * Client features send a small, validated task hint (for example "whiteboard"
 * or "document_parse"). The router turns that hint into provider order,
 * model choice, token budget, timeout policy and RAG behaviour. Unknown hints
 * safely fall back to the general interactive chat route.
 */

export type AiTask =
  | "chat"
  | "tutor"
  | "lesson"
  | "whiteboard"
  | "whiteboard_call"
  | "whiteboard_transcribe"
  | "document_parse"
  | "marking"
  | "flashcards"
  | "theory_answer"
  | "mistake_explanation"
  | "shared_activity";

export type AiCapabilityTask = AiTask | "embedding" | "narration";

export const AI_TASKS: readonly AiTask[] = [
  "chat",
  "tutor",
  "lesson",
  "whiteboard",
  "whiteboard_call",
  "whiteboard_transcribe",
  "document_parse",
  "marking",
  "flashcards",
  "theory_answer",
  "mistake_explanation",
  "shared_activity",
];

const AI_TASK_SET = new Set<string>(AI_TASKS);

export function isKnownAiTask(value: unknown): value is AiTask {
  return typeof value === "string" && AI_TASK_SET.has(value);
}

export function normalizeAiTask(value: unknown): AiTask {
  return isKnownAiTask(value) ? value : "chat";
}

// Curated defaults. These ids were verified against the live provider
// endpoints; env overrides remain available for operators.
export const DEFAULT_GEMINI_CHAT_MODEL = "gemini-3.8-flash";
export const DEFAULT_GEMINI_EMBED_MODEL = "gemini-embedding-001";
export const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
export const DEFAULT_NVIDIA_MODEL = "qwen/qwen4-35b-a3b";
export const DEFAULT_WHITEBOARD_NVIDIA_MODEL = "thinkingmachines/inkling-2-mini";
export const DEFAULT_NVIDIA_VISION_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
export const DEFAULT_FISH_MODEL = "s3-pro-free";

export interface ModelCapability {
  id: string;
  provider: VaultProvider;
  tasks: readonly AiCapabilityTask[];
  supportsJson: boolean;
  supportsVision: boolean;
  supportsAttachments: boolean;
  maxOutputTokens: number;
  notes: string;
}

/**
 * Curated capability/allowlist registry. Automatic task routing only selects
 * models listed here; it never rotates blindly through the provider catalog.
 */
export const MODEL_CAPABILITY_REGISTRY: readonly ModelCapability[] = [
  {
    id: DEFAULT_GEMINI_CHAT_MODEL,
    provider: "gemini",
    tasks: [
      "chat",
      "tutor",
      "lesson",
      "whiteboard",
      "whiteboard_call",
      "whiteboard_transcribe",
      "document_parse",
      "marking",
      "flashcards",
      "theory_answer",
      "mistake_explanation",
      "shared_activity",
    ],
    supportsJson: true,
    supportsVision: true,
    supportsAttachments: true,
    maxOutputTokens: 8192,
    notes: "Primary multimodal and structured-output provider.",
  },
  {
    id: DEFAULT_GEMINI_EMBED_MODEL,
    provider: "gemini",
    tasks: ["embedding"],
    supportsJson: false,
    supportsVision: false,
    supportsAttachments: false,
    maxOutputTokens: 0,
    notes: "768-dimensional embeddings for textbook and question-bank RAG.",
  },
  {
    id: DEFAULT_GROQ_MODEL,
    provider: "groq",
    tasks: [
      "chat",
      "tutor",
      "lesson",
      "whiteboard",
      "whiteboard_call",
      "whiteboard_transcribe",
      "document_parse",
      "marking",
      "flashcards",
      "theory_answer",
      "mistake_explanation",
      "shared_activity",
    ],
    supportsJson: true,
    supportsVision: false,
    supportsAttachments: false,
    maxOutputTokens: 8192,
    notes: "Fast text fallback for interactive and structured tasks.",
  },
  {
    id: DEFAULT_NVIDIA_MODEL,
    provider: "nvidia",
    tasks: [
      "chat",
      "tutor",
      "lesson",
      "whiteboard_call",
      "whiteboard_transcribe",
      "document_parse",
      "marking",
      "flashcards",
      "theory_answer",
      "mistake_explanation",
      "shared_activity",
    ],
    supportsJson: true,
    supportsVision: false,
    supportsAttachments: false,
    maxOutputTokens: 8192,
    notes: "Default NVIDIA text/JSON fallback; fast and 1M-context capable.",
  },
  {
    id: DEFAULT_WHITEBOARD_NVIDIA_MODEL,
    provider: "nvidia",
    tasks: ["whiteboard"],
    supportsJson: true,
    supportsVision: false,
    supportsAttachments: false,
    maxOutputTokens: 8192,
    notes: "Reasoning model for whiteboard lessons; low reasoning effort and 8k output budget avoid truncation.",
  },
  {
    id: DEFAULT_NVIDIA_VISION_MODEL,
    provider: "nvidia",
    tasks: ["document_parse"],
    supportsJson: true,
    supportsVision: true,
    supportsAttachments: true,
    maxOutputTokens: 8192,
    notes: "Allowlisted vision/long-context candidate; Gemini remains the vision transport.",
  },
  {
    id: DEFAULT_FISH_MODEL,
    provider: "fish",
    tasks: ["narration"],
    supportsJson: false,
    supportsVision: false,
    supportsAttachments: false,
    maxOutputTokens: 0,
    notes: "Lesson narration text-to-speech model.",
  },
];

const NVIDIA_MODEL_IDS = new Set(
  MODEL_CAPABILITY_REGISTRY.filter((model) => model.provider === "nvidia").map((model) => model.id),
);

export function isCuratedNvidiaModel(modelId: string): boolean {
  return NVIDIA_MODEL_IDS.has(modelId);
}

export interface TaskRoutePolicy {
  task: AiTask;
  /** Default ai_usage_log feature label for this task. */
  feature: string;
  providerOrder: readonly VaultProvider[];
  /** "race" starts providers together for lowest latency; "priority" preserves quota on background work. */
  strategy: "race" | "priority";
  nvidiaModel: string;
  /** Optional task-specific env override checked before the global NVIDIA model override. */
  nvidiaModelEnv?: string;
  /** Dedicated task models are not displaced by NVIDIA_CHAT_MODEL. */
  dedicatedNvidiaModel?: boolean;
  maxTokens: number;
  /** Optional provider reasoning effort (currently sent to Inkling only). */
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
  electionDeadlineMs?: number;
  headersTimeoutMs?: number;
  idleTimeoutMs?: number;
  textTimeoutMs?: number;
  /** Skip the interactive RAG lookup when the prompt already contains the source material. */
  skipRag: boolean;
  /** Optional task-specific cap for embedding + both retrieval legs. */
  ragTotalBudgetMs?: number;
  /** Optional task-specific cap for the query embedding leg. */
  ragEmbedBudgetMs?: number;
  /** Hedge launch stagger for streaming; defaults to 500ms. */
  hedgeStaggerMs?: number;
  /** Wait for the first meaningful content token before selecting a lane. */
  contentFirstHedge?: boolean;
  json?: boolean;
}

const DEFAULT_PROVIDER_ORDER: readonly VaultProvider[] = ["gemini", "groq", "nvidia"];

const GENERAL_ROUTE = {
  providerOrder: DEFAULT_PROVIDER_ORDER,
  strategy: "race" as const,
  nvidiaModel: DEFAULT_NVIDIA_MODEL,
  maxTokens: 8192,
  skipRag: false,
};

export const TASK_ROUTES: Readonly<Record<AiTask, TaskRoutePolicy>> = {
  chat: { ...GENERAL_ROUTE, task: "chat", feature: "chat-proxy" },
  tutor: { ...GENERAL_ROUTE, task: "tutor", feature: "tutor" },
  lesson: { ...GENERAL_ROUTE, task: "lesson", feature: "lesson" },
  flashcards: { ...GENERAL_ROUTE, task: "flashcards", feature: "flashcards" },
  theory_answer: { ...GENERAL_ROUTE, task: "theory_answer", feature: "theory-answer" },
  mistake_explanation: {
    ...GENERAL_ROUTE,
    task: "mistake_explanation",
    feature: "mistake-explanation",
  },
  shared_activity: { ...GENERAL_ROUTE, task: "shared_activity", feature: "shared-activity" },
  marking: {
    ...GENERAL_ROUTE,
    task: "marking",
    feature: "marking",
    skipRag: true,
  },
  document_parse: {
    ...GENERAL_ROUTE,
    task: "document_parse",
    feature: "document-parse",
    // Parsing is background work: try Gemini first, then fall back to Groq
    // and NVIDIA instead of triple-sending the full document to every provider.
    strategy: "priority",
    maxTokens: 8192,
    electionDeadlineMs: 60_000,
    textTimeoutMs: 60_000,
    skipRag: true,
    json: true,
  },
  whiteboard: {
    task: "whiteboard",
    feature: "whiteboard",
    providerOrder: DEFAULT_PROVIDER_ORDER,
    strategy: "race",
    nvidiaModel: DEFAULT_WHITEBOARD_NVIDIA_MODEL,
    nvidiaModelEnv: "NVIDIA_WHITEBOARD_MODEL",
    dedicatedNvidiaModel: true,
    maxTokens: 8192,
    reasoningEffort: "low",
    electionDeadlineMs: 100_000,
    headersTimeoutMs: 100_000,
    idleTimeoutMs: 120_000,
    textTimeoutMs: 100_000,
    // Whiteboard lessons benefit from verified textbook and past-question
    // grounding, but must not stall the first board frame on slow retrieval.
    skipRag: false,
    ragTotalBudgetMs: 4_500,
    ragEmbedBudgetMs: 2_500,
  },
  whiteboard_call: {
    task: "whiteboard_call",
    feature: "whiteboard-call",
    providerOrder: DEFAULT_PROVIDER_ORDER,
    strategy: "race",
    nvidiaModel: DEFAULT_NVIDIA_MODEL,
    nvidiaModelEnv: "NVIDIA_WHITEBOARD_CALL_MODEL",
    maxTokens: 4096,
    reasoningEffort: "minimal",
    electionDeadlineMs: 18_000,
    headersTimeoutMs: 8_000,
    idleTimeoutMs: 25_000,
    textTimeoutMs: 10_000,
    // Calls speak first from the model response: skip retrieval on the
    // interactive audio path so no embedding/DB leg delays first audio.
    skipRag: true,
    hedgeStaggerMs: 120,
    contentFirstHedge: true,
  },
  whiteboard_transcribe: {
    task: "whiteboard_transcribe",
    feature: "whiteboard-transcribe",
    providerOrder: DEFAULT_PROVIDER_ORDER,
    strategy: "race",
    nvidiaModel: DEFAULT_NVIDIA_MODEL,
    maxTokens: 600,
    electionDeadlineMs: 14_000,
    headersTimeoutMs: 5_000,
    idleTimeoutMs: 10_000,
    textTimeoutMs: 10_000,
    skipRag: true,
  },
};

export function resolveTaskRoute(task?: string | null): TaskRoutePolicy {
  return TASK_ROUTES[normalizeAiTask(task)];
}
