import {
  describeFishAudioError,
  FISH_DEFAULT_MODEL,
  FISH_DEFAULT_REFERENCE_ID,
  FISH_SELF_URL,
  FISH_TTS_URL,
  FishAudioError,
  inspectFishKey,
  normalizeFishApiKey,
  resolveFishModel,
  synthesizeFishSpeech,
  validateFishKey,
} from "./fish-audio.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const originalFetch = globalThis.fetch;

function mockFetch(
  handler: (url: string, init: RequestInit) => Promise<Response>,
): Array<{ url: string; init: RequestInit }> {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch =
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string"
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
      const requestInit = init ?? {};
      calls.push({ url, init: requestInit });
      return await handler(url, requestInit);
    }) as typeof fetch;
  return calls;
}

function audioResponse() {
  return new Response(new Uint8Array([0x49, 0x44, 0x33]), {
    status: 200,
    headers: { "content-type": "audio/mpeg" },
  });
}

function selfResponse(overrides: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      _id: "key-id",
      name: "Test key",
      masked_key: "sk-fish-****test",
      key_type: "scoped",
      scopes: ["tts:write"],
      effective_scopes: ["tts:write"],
      created_at: "2026-12-01T00:00:00Z",
      expires_at: null,
      spend_limit_usd: null,
      spend_remaining_usd: null,
      spend_limit_exceeded: false,
      ...overrides,
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );
}

Deno.test("Fish TTS sends the documented request and returns audio", async () => {
  const calls = mockFetch(() => Promise.resolve(audioResponse()));

  try {
    const result = await synthesizeFishSpeech(
      "sk-fish-test",
      "  Hello   class.  ",
      {
        model: FISH_DEFAULT_MODEL,
        referenceId: FISH_DEFAULT_REFERENCE_ID,
      },
    );
    assert(result.audio.byteLength === 3, "Audio bytes should be preserved.");
    assert(
      result.model === FISH_DEFAULT_MODEL,
      "The default Fish model should be used.",
    );
    assert(
      result.referenceId === FISH_DEFAULT_REFERENCE_ID,
      "The default voice should be used.",
    );

    assert(calls.length === 1, "Exactly one Fish request should be made.");
    const { url, init } = calls[0];
    assert(
      url === FISH_TTS_URL,
      "The request should target the Fish TTS endpoint.",
    );

    const headers = init.headers as Record<string, string>;
    assert(
      headers.Authorization === "Bearer sk-fish-test",
      "The key should be sent as a bearer token.",
    );
    assert(
      headers.model === FISH_DEFAULT_MODEL,
      "The model should travel in the model header.",
    );

    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    assert(
      body.text === "Hello class.",
      "Whitespace should be normalized before synthesis.",
    );
    assert(body.format === "mp3", "The client expects mp3 audio.");
    assert(
      body.reference_id === FISH_DEFAULT_REFERENCE_ID,
      "The teaching voice should be selected.",
    );
    assert(body.latency === "balanced", "Balanced latency should remain the default.");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("Fish key normalization fixes pasted Bearer, quote, and newline wrappers", async () => {
  assert(
    normalizeFishApiKey(' "Bearer sk-fish-abc"\n') === "sk-fish-abc",
    "Bearer prefix, quotes, and whitespace should be stripped.",
  );
  assert(
    normalizeFishApiKey("FISH_API_KEY='sk-fish-abc'") === "sk-fish-abc",
    "Environment assignment quoting should be stripped.",
  );

  const calls = mockFetch(() => Promise.resolve(audioResponse()));
  try {
    await synthesizeFishSpeech(
      ' Authorization: Bearer "sk-fish-abc"\n',
      "Hello class.",
      { referenceId: FISH_DEFAULT_REFERENCE_ID },
    );
    const headers = calls[0].init.headers as Record<string, string>;
    assert(
      headers.Authorization === "Bearer sk-fish-abc",
      "Stored keys with a copied Bearer prefix should still work.",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("Fish model resolution ignores typos and stray whitespace", () => {
  const previous = Deno.env.get("FISH_MODEL");
  try {
    Deno.env.set("FISH_MODEL", " s3-pro-free ");
    assert(
      resolveFishModel() === "s3-pro-free",
      "Documented models should be trimmed.",
    );
    Deno.env.set("FISH_MODEL", "s3-pro-fre");
    assert(
      resolveFishModel() === FISH_DEFAULT_MODEL,
      "Unknown models must not silently bill as paid s3-pro.",
    );
    Deno.env.set("FISH_MODEL", "s3-pro");
    assert(
      resolveFishModel() === "s3-pro",
      "Explicit paid models remain available when configured correctly.",
    );
  } finally {
    if (previous === undefined) Deno.env.delete("FISH_MODEL");
    else Deno.env.set("FISH_MODEL", previous);
  }
});

Deno.test("Fish TTS forwards low latency for live voice calls", async () => {
  const calls = mockFetch(() => Promise.resolve(audioResponse()));

  try {
    await synthesizeFishSpeech("sk-fish-test", "Hello class.", {
      model: FISH_DEFAULT_MODEL,
      referenceId: FISH_DEFAULT_REFERENCE_ID,
      latency: "low",
    });
    const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
    assert(body.latency === "low", "Low latency should be forwarded to Fish.");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("Fish failures surface the status without leaking the key", async () => {
  mockFetch(() =>
    Promise.resolve(
      new Response(JSON.stringify({ message: "invalid token" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    )
  );

  try {
    let failure: unknown;
    try {
      await synthesizeFishSpeech("sk-fish-secret-value", "Hello", {
        model: FISH_DEFAULT_MODEL,
        referenceId: FISH_DEFAULT_REFERENCE_ID,
      });
    } catch (error) {
      failure = error;
    }

    assert(
      failure instanceof FishAudioError,
      "A Fish failure should be a typed error.",
    );
    assert(failure.status === 401, "The upstream status should be preserved.");
    assert(
      !failure.message.includes("sk-fish-secret-value"),
      "The key must never appear in an error.",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("Fish key introspection parses scopes and spend state", async () => {
  const calls = mockFetch(() =>
    Promise.resolve(
      selfResponse({
        key_type: "scoped",
        scopes: ["agents:read"],
        effective_scopes: ["agents:read"],
        spend_limit_usd: "10.00",
        spend_remaining_usd: "4.25",
        spend_limit_exceeded: false,
      }),
    )
  );

  try {
    const info = await inspectFishKey("sk-fish-test");
    assert(calls.length === 1, "Introspection makes one GET request.");
    assert(calls[0].url === FISH_SELF_URL, "It should target /apikey/self.");
    assert(calls[0].init.method === "GET", "Introspection must use GET.");
    assert(info.keyType === "scoped", "Key type should be parsed.");
    assert(
      info.effectiveScopes.join(",") === "agents:read",
      "Effective scopes should be parsed.",
    );
    assert(info.spendRemainingUsd === "4.25", "Spend balance should be parsed.");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("The admin test reports a rejected Fish key", async () => {
  const calls = mockFetch((url) => {
    if (url === FISH_SELF_URL) return Promise.resolve(selfResponse());
    return Promise.resolve(
      new Response(JSON.stringify({ message: "insufficient balance" }), {
        status: 402,
        headers: { "content-type": "application/json" },
      }),
    );
  });

  try {
    const result = await validateFishKey("sk-fish-test", {
      model: FISH_DEFAULT_MODEL,
      referenceId: FISH_DEFAULT_REFERENCE_ID,
    });
    assert(!result.ok, "A 402 response should fail validation.");
    assert(
      result.provider === "Fish Audio",
      "The result should identify Fish Audio.",
    );
    assert(
      result.model === FISH_DEFAULT_MODEL,
      "The result should report the tested model.",
    );
    assert(
      result.error?.includes("402") === true,
      "The result should include the upstream status.",
    );
    assert(
      result.error?.includes("Fish Audio") === true,
      "The result should include actionable Fish Audio guidance.",
    );

    assert(calls.length === 2, "Validation should introspect then synthesize.");
    const ttsCall = calls.find((call) => call.url === FISH_TTS_URL);
    assert(ttsCall, "Validation should still synthesize a sample.");
    const body = JSON.parse(String(ttsCall.init.body)) as Record<
      string,
      unknown
    >;
    assert(
      body.reference_id === undefined,
      "Key validation should use Fish's default voice, not the custom teaching voice.",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("The admin test explains keys from fish.ai that lack tts:write", async () => {
  const calls = mockFetch(() =>
    Promise.resolve(
      selfResponse({
        key_type: "scoped",
        scopes: ["agents:read", "models:read"],
        effective_scopes: ["agents:read", "models:read"],
      }),
    )
  );

  try {
    const result = await validateFishKey("sk-fish-test");
    assert(!result.ok, "A key without tts:write should fail validation.");
    assert(
      result.error?.includes("tts:write") === true,
      "The error should name the required scope.",
    );
    assert(
      result.error?.includes("fish.audio") === true,
      "The error should tell the admin where to create the right key.",
    );
    assert(
      result.error?.includes("fish.ai") === true,
      "The error should explain that fish.ai keys cannot speak.",
    );
    assert(
      calls.length === 1,
      "Missing-scope keys should not waste a TTS call.",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("The admin test stops on an invalid key from /apikey/self", async () => {
  const calls = mockFetch(() =>
    Promise.resolve(
      new Response(JSON.stringify({ status: 401, message: "Invalid Token" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    )
  );

  try {
    const result = await validateFishKey("sk-fish-bad");
    assert(!result.ok, "A 401 key check should fail validation.");
    assert(result.error?.includes("401") === true, "The status should be shown.");
    assert(
      result.error?.includes("fish.audio") === true,
      "The error should point to the correct console.",
    );
    assert(calls.length === 1, "An invalid key should not attempt TTS.");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("Fish scope and concurrency headers produce actionable errors", () => {
  const scopeError = new FishAudioError(
    403,
    "this API key does not have the required scope for this endpoint",
    { code: "insufficient_scope", requiredScope: "tts:write" },
  );
  const scopeMessage = describeFishAudioError(scopeError, FISH_DEFAULT_MODEL);
  assert(scopeMessage.includes("[403]"), "The scope error keeps its status.");
  assert(scopeMessage.includes("tts:write"), "The required scope is named.");
  assert(
    scopeMessage.includes("fish.ai"),
    "The scope error explains the fish.ai trap.",
  );

  const concurrency = new FishAudioError(
    429,
    "Too many requests. You have exceeded your current concurrency limit.",
    { code: "concurrency_exceeded" },
  );
  const concurrencyMessage = describeFishAudioError(concurrency, FISH_DEFAULT_MODEL);
  assert(
    concurrencyMessage.includes("concurrency"),
    "Concurrency errors should be described as transient capacity, not quota.",
  );
});

Deno.test("A JSON body with a 200 status is rejected as non-audio", async () => {
  mockFetch(() =>
    Promise.resolve(
      new Response(JSON.stringify({ message: "not audio" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    )
  );

  try {
    let failure: unknown;
    try {
      await synthesizeFishSpeech("sk-fish-test", "Hello", {
        model: FISH_DEFAULT_MODEL,
        referenceId: FISH_DEFAULT_REFERENCE_ID,
      });
    } catch (error) {
      failure = error;
    }
    assert(
      failure instanceof FishAudioError,
      "A JSON success body should be rejected.",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
