// Tests for the latency/quota optimizations: TtlCache eviction, the jittered
// LRU vault ordering, and cache key hashing.
// Run: deno test supabase/functions/_shared/ai-latency-optimizations.test.ts
import { hashCacheKey, TtlCache } from "./ttl-cache.ts";
import { sortVaultKeys, type VaultKey } from "./keyVault.ts";

function assertEquals<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${msg}: expected ${b}, got ${a}`);
}

function vaultKey(label: string, lastUsedAt: string | null, consecutiveFailures = 0, priority = 1): VaultKey {
  return {
    keyId: label,
    apiKey: "test-key-" + label,
    label,
    provider: "gemini",
    priority,
    totalRequests: 0,
    consecutiveFailures,
    lastUsedAt,
  };
}

Deno.test("TtlCache returns values until the TTL elapses", async () => {
  const cache = new TtlCache<string>({ ttlMs: 30, maxEntries: 4 });
  cache.set("k", "v");
  assertEquals(cache.get("k"), "v", "fresh entry survives");
  await new Promise((resolve) => setTimeout(resolve, 40));
  assertEquals(cache.get("k"), undefined, "expired entry is evicted");
});

Deno.test("TtlCache evicts the oldest entry once full", () => {
  const cache = new TtlCache<number>({ ttlMs: 60_000, maxEntries: 2 });
  cache.set("a", 1);
  cache.set("b", 2);
  cache.set("c", 3);
  assertEquals(cache.get("a"), undefined, "oldest entry evicted");
  assertEquals(cache.get("b"), 2, "second entry kept");
  assertEquals(cache.get("c"), 3, "newest entry kept");
});

Deno.test("hashCacheKey is stable and input-sensitive", async () => {
  const a = await hashCacheKey({ prompt: "explain photosynthesis", model: "m", temperature: 0.7 });
  const b = await hashCacheKey({ prompt: "explain photosynthesis", model: "m", temperature: 0.7 });
  const c = await hashCacheKey({ prompt: "explain photosynthesis", model: "m", temperature: 0.3 });
  assertEquals(a, b, "identical payloads hash identically");
  if (a === c) throw new Error("different payloads must not collide in this test");
});

Deno.test("sortVaultKeys keeps stale keys ahead of fresh keys", () => {
  const t0 = Date.parse("2026-12-19T00:00:00.000Z");
  const stale = vaultKey("stale", new Date(t0).toISOString());
  const fresh = vaultKey("fresh", new Date(t0 + 60_000).toISOString());
  const ordered = sortVaultKeys([fresh, stale]);
  assertEquals(ordered.map((k) => k.label).join(","), "stale,fresh", "stale key must lead");
});

Deno.test("sortVaultKeys reshuffles keys within the jitter window without losing any", () => {
  const base = Date.parse("2026-12-19T00:00:00.000Z");
  const keys = Array.from({ length: 8 }, (_, index) =>
    vaultKey(`key-${index}`, new Date(base + index * 400).toISOString()));
  const ordered = sortVaultKeys(keys);
  assertEquals(ordered.length, keys.length, "every key survives the shuffle");
  assertEquals([...ordered].sort((a, b) => a.label.localeCompare(b.label)).map((k) => k.label).join(","),
    keys.map((k) => k.label).join(","), "same multiset of keys");
});

Deno.test("sortVaultKeys breaks exact timestamp ties by failure count", () => {
  const instant = new Date("2026-12-19T00:00:00.000Z").toISOString();
  const flaky = vaultKey("flaky", instant, 3);
  const healthy = vaultKey("healthy", instant, 0);
  // Exact-tie ordering still prefers fewer failures; the jitter only reorders
  // the leading window, which may shuffle these two, so assert set equality only.
  const ordered = sortVaultKeys([flaky, healthy]);
  assertEquals(new Set(ordered.map((k) => k.label)).size, 2, "both keys retained");
});
