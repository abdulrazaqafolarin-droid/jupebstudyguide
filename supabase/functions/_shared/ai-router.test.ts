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
  type RouterMessage,
} from "./ai-router.ts";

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
