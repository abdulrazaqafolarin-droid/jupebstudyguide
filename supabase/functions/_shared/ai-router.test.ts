// Regression tests for the transient-retry election logic.
// Run: deno test supabase/functions/_shared/ai-router.test.ts
// The 2026-10-30 outage: free-tier Gemini returned 503 "high demand" spikes
// and >12s header latency; the router tried each key exactly once, so every
// spike became a full outage. These tests pin the retry contract.
import {
  classifyError,
  transientRetryDelayMs,
  TRANSIENT_RETRY_DELAYS_MS,
  type KeyAttemptFailure,
  canUseTextFallback,
  providerOrderForMessages,
  interleaveStreamLanes,
  modelFor,
  withTaskDefaults,
  type RouterMessage,
} from "./ai-router.ts";
import {
  MODEL_CAPABILITY_REGISTRY,
  isCuratedNvidiaModel,
  normalizeAiTask,
  resolveTaskRoute,
} from "./ai-task-routing.ts";

function assertEquals(actual: unknown, expected: unknown, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function failure(kind: KeyAttemptFailure["kind"], status = 503): KeyAttemptFailure {
  return { label: "test", kind, status, detail: `${status}: test` };
}

Deno.test("transient failure retries once with the first delay", () => {
  const delay = transientRetryDelayMs(failure("transient"), 0, Date.now() + 60_000);
  assertEquals(delay, TRANSIENT_RETRY_DELAYS_MS[0], "first transient retry delay");
});

Deno.test("transient failure does not retry beyond the delay list", () => {
  const delay = transientRetryDelayMs(failure("transient"), 1, Date.now() + 60_000);
  assertEquals(delay, null, "second attempt must not retry");
});

Deno.test("quota failures never retry (escalating vault cooldown handles them)", () => {
  const delay = transientRetryDelayMs(failure("quota", 429), 0, Date.now() + 60_000);
  assertEquals(delay, null, "quota must not retry");
});

Deno.test("fatal failures never retry (auth/config needs a human)", () => {
  const delay = transientRetryDelayMs(failure("fatal", 401), 0, Date.now() + 60_000);
  assertEquals(delay, null, "fatal must not retry");
});

Deno.test("retry is skipped when it would overshoot the election deadline", () => {
  const delay = transientRetryDelayMs(failure("transient"), 0, Date.now() + TRANSIENT_RETRY_DELAYS_MS[0] - 5);
  assertEquals(delay, null, "deadline-clamped retry");
});

Deno.test("classifyError: Google 503 UNAVAILABLE is transient", () => {
  const body = `{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}`;
  assertEquals(classifyError(503, body), "transient", "503 classification");
});

Deno.test("classifyError: 429 quota text is quota even on odd statuses", () => {
  const body = `{"error":{"code":429,"message":"You exceeded your current quota"}}`;
  assertEquals(classifyError(429, body), "quota", "429 classification");
});


Deno.test("audio attachments stay Gemini-only and accept codecs MIME parameters", () => {
  const messages = [
    {
      role: "user",
      content: "Transcribe this voice note.",
      attachment: {
        base64: "aGVsbG8=",
        mimeType: "audio/webm;codecs=opus",
        name: "voice-clip.webm",
      },
    },
  ];
  assertEquals(providerOrderForMessages(messages).join(","), "gemini", "audio uses Gemini inline input");
  assertEquals(canUseTextFallback(messages), false, "audio cannot be stripped for a text-only fallback");
});

Deno.test("mixed image and PDF attachments stay on Gemini and block text fallback", () => {
  const messages: RouterMessage[] = [
    {
      role: "user",
      content: "Use the worksheet and the photo.",
      attachments: [
        { base64: "JVBERg==", mimeType: "application/pdf", name: "worksheet.pdf" },
        { base64: "aGVsbG8=", mimeType: "image/png", name: "question.png" },
      ],
    },
  ];
  assertEquals(providerOrderForMessages(messages).join(","), "gemini", "mixed attachments use Gemini");
  assertEquals(canUseTextFallback(messages), false, "mixed attachments cannot drop the image");
});

Deno.test("PDF-only attachments may fall back to text providers", () => {
  const messages: RouterMessage[] = [
    {
      role: "user",
      content: "Read the worksheet.",
      attachments: [
        { base64: "JVBERg==", mimeType: "application/pdf", name: "worksheet.pdf" },
      ],
    },
  ];
  assertEquals(providerOrderForMessages(messages).join(","), "gemini", "PDF still starts on Gemini");
  assertEquals(canUseTextFallback(messages), true, "PDF-only requests can still use text fallback");
});

Deno.test("image attachments are routed exclusively through Gemini Vision", () => {
  const messages: RouterMessage[] = [{
    role: "user",
    content: "Explain the circuit in this question.",
    attachment: { base64: "aGVsbG8=", mimeType: "image/png", name: "question.png" },
  }];
  assertEquals(providerOrderForMessages(messages).join(","), "gemini", "vision-only provider order");
});

Deno.test("text-only messages retain normal provider failover", () => {
  const messages: RouterMessage[] = [{
    role: "user",
    content: "Explain Newton's second law.",
  }];
  assertEquals(providerOrderForMessages(messages).join(","), "gemini,groq,nvidia", "text provider order");
});


Deno.test("image attachments cannot use text-only provider fallback", () => {
  const messages: RouterMessage[] = [{
    role: "user",
    content: "Explain this diagram.",
    attachment: { base64: "aGVsbG8=", mimeType: "image/jpeg", name: "question.jpg" },
  }];
  assertEquals(canUseTextFallback(messages), false, "image fallback must be blocked");
});

Deno.test("non-image document attachments retain their existing text fallback", () => {
  const messages: RouterMessage[] = [{
    role: "user",
    content: "Summarize this document.",
    attachment: { base64: "aGVsbG8=", mimeType: "application/pdf", name: "notes.pdf" },
  }];
  assertEquals(canUseTextFallback(messages), true, "document fallback remains available");
});

function resolved(label: string): { keyId: string; label: string; apiKey: string; fromEnv: boolean } {
  return { keyId: label, label, apiKey: `secret-${label}`, fromEnv: false };
}

Deno.test("stream lanes round-robin keys across providers", () => {
  const lanes = interleaveStreamLanes(
    {
      gemini: [resolved("g1"), resolved("g2"), resolved("g3")],
      groq: [resolved("q1")],
      nvidia: [resolved("n1"), resolved("n2")],
    },
    ["gemini", "groq", "nvidia"],
  );
  assertEquals(
    lanes.map((lane) => lane.key.label).join(","),
    "g1,q1,n1,g2,n2,g3",
    "provider diversity comes before exhausting one pool",
  );
});

Deno.test("stream lanes tolerate an empty provider pool", () => {
  const lanes = interleaveStreamLanes(
    { gemini: [resolved("g1")], groq: [], nvidia: [resolved("n1")] },
    ["gemini", "groq", "nvidia"],
  );
  assertEquals(lanes.map((lane) => lane.key.label).join(","), "g1,n1", "no empty lane is emitted");
});

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void,
): Promise<void> {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, Deno.env.get(key));
    if (value === undefined) Deno.env.delete(key);
    else Deno.env.set(key, value);
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [key, value] of previous) {
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
    });
}

Deno.test("unknown task hints fall back to general chat", () => {
  assertEquals(normalizeAiTask(undefined), "chat", "missing task");
  assertEquals(normalizeAiTask("whiteboard"), "whiteboard", "known task preserved");
  assertEquals(normalizeAiTask("not-a-real-task"), "chat", "unknown task is safe");
});

Deno.test("whiteboard task selects Inkling with long timeouts and bounded RAG", () => {
  const route = resolveTaskRoute("whiteboard");
  assertEquals(route.feature, "whiteboard", "whiteboard feature label");
  assertEquals(route.maxTokens, 8192, "whiteboard token cap leaves room for reasoning");
  assertEquals(route.reasoningEffort, "low", "whiteboard uses low reasoning effort");
  assertEquals(route.skipRag, false, "whiteboard uses grounded textbook/question RAG");
  assertEquals(route.ragTotalBudgetMs, 4_500, "whiteboard RAG total budget");
  assertEquals(route.ragEmbedBudgetMs, 2_500, "whiteboard RAG embedding budget");
  assertEquals(route.electionDeadlineMs, 100_000, "whiteboard election deadline");
  assertEquals(route.headersTimeoutMs, 100_000, "whiteboard header timeout");
  assertEquals(route.idleTimeoutMs, 120_000, "whiteboard idle timeout");
  assertEquals(route.textTimeoutMs, 100_000, "whiteboard fallback timeout");
  assertEquals(
    route.providerOrder.join(","),
    "gemini,groq,nvidia",
    "whiteboard keeps provider failover",
  );
  const routed = withTaskDefaults({ task: "whiteboard" });
  assertEquals(routed.maxTokens, 8192, "task defaults propagate whiteboard token budget");
  assertEquals(routed.reasoningEffort, "low", "task defaults propagate reasoning effort");
  const override = withTaskDefaults({ task: "whiteboard", reasoningEffort: "minimal" });
  assertEquals(override.reasoningEffort, "minimal", "explicit reasoning effort wins");
});

Deno.test("voice call and transcription routes use fast, RAG-free policies", () => {
  const call = resolveTaskRoute("whiteboard_call");
  assertEquals(call.feature, "whiteboard-call", "call feature label");
  assertEquals(call.maxTokens, 4096, "call token budget");
  assertEquals(call.reasoningEffort, "minimal", "call reasoning effort");
  assertEquals(call.skipRag, true, "voice calls skip RAG");
  assertEquals(call.electionDeadlineMs, 18_000, "call election deadline");
  assertEquals(call.headersTimeoutMs, 8_000, "call header timeout");
  assertEquals(call.idleTimeoutMs, 25_000, "call idle timeout");
  assertEquals(call.textTimeoutMs, 10_000, "call fallback timeout");
  assertEquals(call.hedgeStaggerMs, 120, "call hedges quickly");
  assertEquals(call.contentFirstHedge, true, "call waits for content before picking a lane");
  const routedCall = withTaskDefaults({ task: "whiteboard_call" });
  assertEquals(routedCall.hedgeStaggerMs, 120, "task defaults propagate hedge stagger");
  assertEquals(routedCall.contentFirstHedge, true, "task defaults propagate content-first hedging");
  const override = withTaskDefaults({
    task: "whiteboard_call",
    hedgeStaggerMs: 250,
    contentFirstHedge: false,
  });
  assertEquals(override.hedgeStaggerMs, 250, "explicit hedge stagger wins");
  assertEquals(override.contentFirstHedge, false, "explicit content-first flag wins");

  const transcribe = resolveTaskRoute("whiteboard_transcribe");
  assertEquals(transcribe.task, "whiteboard_transcribe", "transcription route task");
  assertEquals(transcribe.maxTokens, 600, "transcription token budget");
  assertEquals(transcribe.skipRag, true, "transcription skips RAG");
  assertEquals(transcribe.electionDeadlineMs, 14_000, "transcription election deadline");
  assertEquals(transcribe.headersTimeoutMs, 5_000, "transcription header timeout");
  assertEquals(transcribe.idleTimeoutMs, 10_000, "transcription idle timeout");
  assertEquals(normalizeAiTask("whiteboard_call"), "whiteboard_call", "call task is known");
  assertEquals(normalizeAiTask("whiteboard_transcribe"), "whiteboard_transcribe", "transcription task is known");
});

Deno.test("document parsing is a priority structured task that skips RAG", () => {
  const route = resolveTaskRoute("document_parse");
  assertEquals(route.strategy, "priority", "document parse tries providers in order");
  assertEquals(route.skipRag, true, "document parse skips interactive RAG");
  assertEquals(route.json, true, "document parse requests JSON");
  assertEquals(route.maxTokens, 8192, "document parse token budget");
  assertEquals(route.electionDeadlineMs, 60_000, "document parse election deadline");
  const routed = withTaskDefaults({ task: "document_parse" });
  assertEquals(routed.feature, "document-parse", "document parse feature label");
  assertEquals(routed.json, true, "task defaults propagate JSON mode");
  assertEquals(routed.textTimeoutMs, 60_000, "task defaults propagate text timeout");
});

Deno.test("marking skips RAG while interactive chat keeps it", () => {
  const marking = resolveTaskRoute("marking");
  assertEquals(marking.skipRag, true, "marking prompt already has the answer");
  assertEquals(marking.feature, "marking", "marking feature label");
  const chat = resolveTaskRoute("chat");
  assertEquals(chat.skipRag, false, "normal chat keeps RAG");
  assertEquals(chat.feature, "chat-proxy", "normal chat feature label");
  assertEquals(chat.maxTokens, 8192, "normal chat token budget");
});

Deno.test("task-aware NVIDIA models come from the curated allowlist", () => {
  for (const model of MODEL_CAPABILITY_REGISTRY.filter((entry) => entry.provider === "nvidia")) {
    assertEquals(isCuratedNvidiaModel(model.id), true, `registry model ${model.id} is allowlisted`);
  }
  assertEquals(isCuratedNvidiaModel("moonshotai/kimi-k2.6"), false, "EOL model is not allowlisted");
  return withEnv(
    {
      NVIDIA_MODEL: undefined,
      NVIDIA_CHAT_MODEL: undefined,
      NVIDIA_JSON_MODEL: undefined,
      NVIDIA_WHITEBOARD_MODEL: undefined,
    },
    () => {
      const chat = withTaskDefaults({ task: "chat" });
      assertEquals(modelFor("nvidia", chat), "qwen/qwen4-35b-a3b", "chat uses Qwen");
      const whiteboard = withTaskDefaults({ task: "whiteboard" });
      assertEquals(
        modelFor("nvidia", whiteboard),
        "thinkingmachines/inkling-2-mini",
        "whiteboard uses Inkling",
      );
      const parse = withTaskDefaults({ task: "document_parse" });
      assertEquals(modelFor("nvidia", parse), "qwen/qwen4-35b-a3b", "document parse uses Qwen");
    },
  );
});

Deno.test("explicit and env NVIDIA overrides keep their precedence", () => {
  return withEnv(
    {
      NVIDIA_MODEL: "custom/global",
      NVIDIA_CHAT_MODEL: "custom/chat",
      NVIDIA_JSON_MODEL: undefined,
      NVIDIA_WHITEBOARD_MODEL: undefined,
    },
    async () => {
      const whiteboard = withTaskDefaults({ task: "whiteboard" });
      assertEquals(
        modelFor("nvidia", whiteboard),
        "thinkingmachines/inkling-2-mini",
        "global/chat NVIDIA overrides must not displace the dedicated whiteboard model",
      );
      const chat = withTaskDefaults({ task: "chat" });
      assertEquals(modelFor("nvidia", chat), "custom/global", "global NVIDIA_MODEL applies to chat");
      const explicit = withTaskDefaults({
        task: "whiteboard",
        nvidiaModel: "custom/explicit",
        maxTokens: 1234,
        electionDeadlineMs: 5000,
      });
      assertEquals(modelFor("nvidia", explicit), "custom/explicit", "explicit model wins");
      assertEquals(explicit.maxTokens, 1234, "explicit token budget wins");
      assertEquals(explicit.electionDeadlineMs, 5000, "explicit deadline wins");

      await withEnv({ NVIDIA_WHITEBOARD_MODEL: "custom/whiteboard" }, () => {
        const routed = withTaskDefaults({ task: "whiteboard" });
        assertEquals(modelFor("nvidia", routed), "custom/whiteboard", "task env override wins");
      });
    },
  );
});
