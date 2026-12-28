import {
  FISH_DEFAULT_MODEL,
  FISH_DEFAULT_REFERENCE_ID,
  FISH_TTS_URL,
  FishAudioError,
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

Deno.test("Fish TTS sends the documented request and returns audio", async () => {
  const calls = mockFetch(() =>
    Promise.resolve(
      new Response(new Uint8Array([0x49, 0x44, 0x33]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      }),
    )
  );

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

Deno.test("Fish TTS forwards low latency for live voice calls", async () => {
  const calls = mockFetch(() =>
    Promise.resolve(
      new Response(new Uint8Array([0x49, 0x44, 0x33]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      }),
    )
  );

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

Deno.test("The admin test reports a rejected Fish key", async () => {
  const calls = mockFetch(() =>
    Promise.resolve(
      new Response(JSON.stringify({ message: "insufficient balance" }), {
        status: 402,
        headers: { "content-type": "application/json" },
      }),
    )
  );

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

    const body = JSON.parse(String(calls[0].init.body)) as Record<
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
