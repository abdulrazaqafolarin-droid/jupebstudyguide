// Tests for the AI access guard and provider-race cancellation contract.
// Run: deno test --allow-env --allow-net=127.0.0.1 --allow-read supabase/functions/_shared/ai.test.ts
import { guardAiAccess } from "./ai.ts";
import { routerStream, routerText } from "./ai-router.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function withEnv(overrides: Record<string, string | undefined>, fn: () => Promise<void>): Promise<void> {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, Deno.env.get(key));
    if (value === undefined) Deno.env.delete(key);
    else Deno.env.set(key, value);
  }
  return fn().finally(() => {
    for (const [key, value] of previous) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  });
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

Deno.test("guardAiAccess runs chat guard and session check concurrently", async () => {
  await withEnv({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
  }, async () => {
    const originalFetch = globalThis.fetch;
    let sessionCalls = 0;
    const guardCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/rpc/current_auth_session_is_active")) {
        sessionCalls += 1;
        return jsonResponse(true);
      }
      throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;
    try {
      const blocked = await guardAiAccess(
        {
          rpc: async (fn: string, args: Record<string, unknown>) => {
            guardCalls.push({ fn, args });
            return { data: { allowed: true, reason: "ok" }, error: null };
          },
        },
        { id: "11111111-1111-1111-1111-111111111111" },
        "jupeb",
        "user-access-token",
      );
      assert(blocked === null, "allowed request must return null");
      assert(sessionCalls === 1, "session check must run exactly once");
      assert(guardCalls.length === 1 && guardCalls[0].fn === "guard_ai_access", "chat purpose must call guard_ai_access");
      assert(guardCalls[0].args.p_daily_limit === 100, "daily limit must be passed");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

Deno.test("guardAiAccess maps embed purpose to guard_embed_access and returns retry-after", async () => {
  await withEnv({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
  }, async () => {
    const originalFetch = globalThis.fetch;
    let calledGuard = "";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/rpc/current_auth_session_is_active")) return jsonResponse(true);
      throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;
    try {
      const blocked = await guardAiAccess(
        {
          rpc: async (fn: string) => {
            calledGuard = fn;
            return {
              data: { allowed: false, reason: "burst", retry_after: 17, is_admin: false },
              error: null,
            };
          },
        },
        { id: "11111111-1111-1111-1111-111111111111" },
        "jamb",
        "user-access-token",
        "embed",
      );
      assert(blocked instanceof Response, "denied request must return a response");
      assert(blocked.status === 429, "burst denial must be 429");
      assert(blocked.headers.get("Retry-After") === "17", "Retry-After must be forwarded");
      const body = await blocked.json();
      assert(String(body.error).includes("embedding"), "embed purpose must use embedding copy");
      assert(calledGuard === "guard_embed_access", "embed purpose must call guard_embed_access");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

Deno.test("guardAiAccess fails closed when session verification transport throws", async () => {
  await withEnv({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
  }, async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    try {
      const blocked = await guardAiAccess(
        {
          rpc: async () => ({ data: { allowed: true, reason: "ok" }, error: null }),
        },
        { id: "11111111-1111-1111-1111-111111111111" },
        "jupeb",
        "user-access-token",
      );
      assert(blocked instanceof Response && blocked.status === 503, "transport failure must be 503");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

Deno.test("guardAiAccess rejects an inactive device session with 401", async () => {
  await withEnv({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
  }, async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/rpc/current_auth_session_is_active")) return jsonResponse(false);
      throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;
    try {
      const blocked = await guardAiAccess(
        {
          rpc: async () => ({ data: { allowed: true, reason: "ok" }, error: null }),
        },
        { id: "11111111-1111-1111-1111-111111111111" },
        "jupeb",
        "user-access-token",
      );
      assert(blocked instanceof Response && blocked.status === 401, "inactive session must be 401");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

Deno.test("routerText aborts losing providers when the first provider answers", async () => {
  await withEnv({
    GEMINI_API_KEY: "test-gemini-key",
    GROQ_API_KEY: "test-groq-key",
    NVIDIA_API_KEY: undefined,
    GEMINI_API_KEYS: undefined,
    GROQ_API_KEYS: undefined,
    NVIDIA_API_KEYS: undefined,
  }, async () => {
    const originalFetch = globalThis.fetch;
    let geminiSignal: AbortSignal | undefined;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("generativelanguage.googleapis.com")) {
        geminiSignal = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => {
          const signal = init?.signal;
          if (signal) {
            signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
          }
        });
      }
      if (url.includes("api.groq.com")) {
        return Promise.resolve(jsonResponse({
          choices: [{ message: { content: "fast groq answer" } }],
          usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
        }));
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }) as typeof fetch;
    try {
      const result = await routerText(
        "system",
        [{ role: "user", content: `race-${crypto.randomUUID()}` }],
        { cache: false, electionDeadlineMs: 5_000 },
        { supabaseUrl: undefined, supabaseKey: undefined, encryptionSecret: undefined },
      );
      assert(result.text === "fast groq answer", "first successful provider must win");
      assert(result.provider === "Groq", "provider attribution must be Groq");
      assert(geminiSignal?.aborted === true, "losing provider request must be aborted");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

Deno.test("NVIDIA fallback uses Qwen4 35B A3B by default and omits unsupported JSON response_format", async () => {
  await withEnv({
    GEMINI_API_KEY: undefined,
    GROQ_API_KEY: undefined,
    NVIDIA_API_KEY: "test-nvidia-key",
    GEMINI_API_KEYS: undefined,
    GROQ_API_KEYS: undefined,
    NVIDIA_API_KEYS: undefined,
    NVIDIA_MODEL: undefined,
    NVIDIA_JSON_MODEL: undefined,
    NVIDIA_CHAT_MODEL: undefined,
  }, async () => {
    const originalFetch = globalThis.fetch;
    const captured: { body?: Record<string, unknown> } = {};
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("integrate.api.nvidia.com")) {
        captured.body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return jsonResponse({
          choices: [{ message: { content: "{\"ok\":true}" } }],
          usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;
    try {
      const ctx = { supabaseUrl: undefined, supabaseKey: undefined, encryptionSecret: undefined };
      const result = await routerText(
        "Return JSON",
        [{ role: "user", content: `nvidia-json-${crypto.randomUUID()}` }],
        { json: true, cache: false, electionDeadlineMs: 5_000, model: "llama-3.3-70b-versatile" },
        ctx,
      );
      assert(result.provider === "NVIDIA", "NVIDIA key must be attributed to NVIDIA");
      assert(captured.body?.model === "qwen/qwen4-35b-a3b", "request must use the working NVIDIA default model");
      assert(!captured.body || !("response_format" in captured.body), "NVIDIA request must omit unsupported response_format");
      assert(!captured.body || !("reasoning_effort" in captured.body), "Qwen request must omit reasoning_effort");

      const override = await routerText(
        "Return JSON",
        [{ role: "user", content: `nvidia-override-${crypto.randomUUID()}` }],
        {
          json: true,
          cache: false,
          electionDeadlineMs: 5_000,
          model: "llama-3.3-70b-versatile",
          nvidiaModel: "nvidia/nemotron-3.5-super-vl-120b-a12b",
        },
        ctx,
      );
      assert(override.provider === "NVIDIA", "NVIDIA override must still be attributed to NVIDIA");
      assert(
        String(captured.body?.model ?? "") === "nvidia/nemotron-3.5-super-vl-120b-a12b",
        "explicit nvidiaModel must override the default",
      );
      assert(!captured.body || !("reasoning_effort" in captured.body), "non-Inkling override must omit reasoning_effort");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

Deno.test("content-first call hedging ignores a 200 stream with no content and selects the lane that speaks", async () => {
  await withEnv({
    GEMINI_API_KEY: "test-gemini-call-key",
    GROQ_API_KEY: "test-groq-call-key",
    NVIDIA_API_KEY: undefined,
    GEMINI_API_KEYS: undefined,
    GROQ_API_KEYS: undefined,
    NVIDIA_API_KEYS: undefined,
  }, async () => {
    const originalFetch = globalThis.fetch;
    const encoder = new TextEncoder();
    let geminiSignal: AbortSignal | undefined;
    let groqStarted = false;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("generativelanguage.googleapis.com")) {
        geminiSignal = init?.signal ?? undefined;
        const headersOnly = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
            init?.signal?.addEventListener("abort", () => {
              controller.error(new DOMException("aborted", "AbortError"));
            }, { once: true });
          },
        });
        return Promise.resolve(new Response(headersOnly, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }));
      }
      if (url.includes("api.groq.com")) {
        groqStarted = true;
        const content = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(
              'data: {"choices":[{"delta":{"content":"Hello from the fast lane"}}]}\n\n' +
                "data: [DONE]\n\n",
            ));
            controller.close();
          },
        });
        return Promise.resolve(new Response(content, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }));
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }) as typeof fetch;
    try {
      const ctx = { supabaseUrl: undefined, supabaseKey: undefined, encryptionSecret: undefined };
      const stream = await routerStream(
        "Speak briefly.",
        [{ role: "user", content: `call-${crypto.randomUUID()}` }],
        { task: "whiteboard_call", cache: false, electionDeadlineMs: 5_000 },
        ctx,
      );
      const text = await new Response(stream).text();
      assert(text.includes("Hello from the fast lane"), "stream must carry the lane that produced content");
      assert(groqStarted, "a faster staggered lane must get a chance to win");
      assert(geminiSignal?.aborted === true, "the content-less lane must be aborted after losing");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

Deno.test("whiteboard route sends Inkling 8k budget with low reasoning effort", async () => {
  await withEnv({
    GEMINI_API_KEY: undefined,
    GROQ_API_KEY: undefined,
    NVIDIA_API_KEY: "test-nvidia-key",
    GEMINI_API_KEYS: undefined,
    GROQ_API_KEYS: undefined,
    NVIDIA_API_KEYS: undefined,
    NVIDIA_MODEL: undefined,
    NVIDIA_JSON_MODEL: undefined,
    NVIDIA_CHAT_MODEL: undefined,
    NVIDIA_WHITEBOARD_MODEL: undefined,
  }, async () => {
    const originalFetch = globalThis.fetch;
    const captured: { body?: Record<string, unknown> } = {};
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("integrate.api.nvidia.com")) {
        captured.body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return jsonResponse({
          choices: [{ message: { content: "Lesson ready" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;
    try {
      const ctx = { supabaseUrl: undefined, supabaseKey: undefined, encryptionSecret: undefined };
      const result = await routerText(
        "Teach with a whiteboard",
        [{ role: "user", content: `whiteboard-${crypto.randomUUID()}` }],
        { task: "whiteboard", cache: false, electionDeadlineMs: 5_000 },
        ctx,
      );
      assert(result.provider === "NVIDIA", "whiteboard must use NVIDIA Inkling");
      assert(
        captured.body?.model === "thinkingmachines/inkling-2-mini",
        "whiteboard must use the dedicated Inkling model",
      );
      assert(captured.body?.max_tokens === 8192, "whiteboard must request the 8k output budget");
      assert(captured.body?.reasoning_effort === "low", "Inkling must receive low reasoning effort");

      const explicit = await routerText(
        "Teach with a whiteboard",
        [{ role: "user", content: `whiteboard-explicit-${crypto.randomUUID()}` }],
        { task: "whiteboard", cache: false, electionDeadlineMs: 5_000, reasoningEffort: "minimal" },
        ctx,
      );
      assert(explicit.provider === "NVIDIA", "explicit effort call still uses NVIDIA");
      assert(String(captured.body?.reasoning_effort) === "minimal", "explicit reasoning effort must win");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
