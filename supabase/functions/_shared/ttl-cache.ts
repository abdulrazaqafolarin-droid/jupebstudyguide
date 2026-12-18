/**
 * Tiny in-memory TTL cache with LRU-ish eviction.
 *
 * Lives per isolate — it is deliberately best-effort (a cold isolate just
 * starts empty) and exists to shield the AI key pool from repeated identical
 * prompts (common in classroom use), not to be a correctness mechanism.
 */

export interface TtlCacheOptions {
  /** Milliseconds an entry stays valid. */
  ttlMs: number;
  /** Maximum entries kept; oldest inserted are evicted first. */
  maxEntries?: number;
}

export interface TtlCacheStats {
  size: number;
  hits: number;
  misses: number;
}

export class TtlCache<V> {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly store = new Map<string, { value: V; expiresAt: number }>();
  private hits = 0;
  private misses = 0;

  constructor(options: TtlCacheOptions) {
    this.ttlMs = Math.max(1, options.ttlMs);
    this.maxEntries = Math.max(1, options.maxEntries ?? 128);
  }

  get size(): number {
    return this.store.size;
  }

  get stats(): TtlCacheStats {
    return { size: this.store.size, hits: this.hits, misses: this.misses };
  }

  get(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }
    // Refresh recency for eviction order.
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: V): void {
    if (this.store.has(key)) this.store.delete(key);
    while (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next();
      if (oldest.done) break;
      this.store.delete(oldest.value);
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }
}

/** Stable SHA-256 hash used as the cache key for a serialized request. */
export async function hashCacheKey(payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
