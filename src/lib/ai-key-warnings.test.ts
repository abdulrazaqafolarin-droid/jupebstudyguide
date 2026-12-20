import { describe, expect, it } from "vitest";
import { computeKeyWarnings, type KeyWarningKey } from "./ai-key-warnings";

const now = Date.parse("2026-12-20T12:00:00.000Z");

function key(overrides: Partial<KeyWarningKey> = {}): KeyWarningKey {
  return {
    id: "key-1",
    label: "Gemini Primary",
    provider: "gemini",
    is_active: true,
    token_exhausted: false,
    cooldown_until: null,
    consecutive_failures: 0,
    revive_count: 0,
    exhausted_cause: null,
    ...overrides,
  };
}

describe("computeKeyWarnings", () => {
  it("warns when no keys are configured", () => {
    expect(computeKeyWarnings([], {}, [], now)).toEqual([
      expect.objectContaining({ code: "no_keys", severity: "critical" }),
    ]);
  });

  it("warns when a provider is down to one healthy key", () => {
    const warnings = computeKeyWarnings([key()], {}, [], now);
    expect(warnings).toContainEqual(expect.objectContaining({
      code: "single_active_key",
      severity: "warning",
      provider: "gemini",
    }));
  });

  it("does not warn about failover capacity when two healthy keys exist", () => {
    const warnings = computeKeyWarnings([
      key({ id: "a", label: "A" }),
      key({ id: "b", label: "B" }),
    ], {}, [], now);
    expect(warnings).toEqual([]);
  });

  it("escalates to critical when every key is exhausted or cooling down", () => {
    const warnings = computeKeyWarnings([
      key({ id: "a", label: "A", token_exhausted: true, exhausted_cause: "quota", revive_count: 3 }),
      key({ id: "b", label: "B", cooldown_until: new Date(now + 60_000).toISOString() }),
    ], {}, [], now);
    expect(warnings).toContainEqual(expect.objectContaining({
      code: "no_usable_key",
      severity: "critical",
      provider: "gemini",
    }));
    expect(warnings).toContainEqual(expect.objectContaining({
      code: "auto_revive_limit",
      keyId: "a",
    }));
    expect(warnings).toContainEqual(expect.objectContaining({
      code: "cooling_down",
      provider: "gemini",
    }));
    expect(warnings[0].severity).toBe("critical");
  });

  it("warns before exhaustion on failure streaks and low success rates", () => {
    const warnings = computeKeyWarnings([
      key({ id: "a", label: "A", consecutive_failures: 4 }),
      key({ id: "b", label: "B" }),
    ], {
      a: { requests: 10, successRate: 0.5, quotaErrors: 4 },
    }, [], now);
    expect(warnings).toContainEqual(expect.objectContaining({
      code: "failure_streak",
      keyId: "a",
    }));
    expect(warnings).toContainEqual(expect.objectContaining({
      code: "low_success_rate",
      keyId: "a",
    }));
  });

  it("warns on a recent quota error spike but ignores old errors", () => {
    const logs = [1, 2, 3].map((index) => ({
      key_id: "a",
      status: "quota_error",
      created_at: new Date(now - index * 60_000).toISOString(),
    }));
    const warnings = computeKeyWarnings([
      key({ id: "a", label: "A" }),
      key({ id: "b", label: "B" }),
    ], {}, logs, now);
    expect(warnings).toContainEqual(expect.objectContaining({ code: "quota_error_spike" }));

    const staleLogs = logs.map((log) => ({
      ...log,
      created_at: new Date(now - 60 * 60_000).toISOString(),
    }));
    expect(computeKeyWarnings([
      key({ id: "a", label: "A" }),
      key({ id: "b", label: "B" }),
    ], {}, staleLogs, now).some((warning) => warning.code === "quota_error_spike")).toBe(false);
  });
});
