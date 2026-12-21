import { describe, expect, it } from "vitest";
import { sanitizeTelemetryStack, screenName } from "./telemetry";

describe("telemetry screenName", () => {
  it("collapses uuids, numeric ids and share tokens", () => {
    const token = "ab".repeat(32);
    expect(screenName(`/shared-quiz/${token}`)).toBe("/shared-quiz/:token");
    expect(screenName(`/shared-activity/${token.toUpperCase()}?conversation=1`)).toBe(
      "/shared-activity/:token?conversation=1",
    );
    expect(screenName("/groups/123e4567-e89b-12d3-a456-426614174000/12345")).toBe(
      "/groups/:id/:n",
    );
  });

  it("does not expose a bare 64-hex segment that is not a share route", () => {
    const token = "cd".repeat(32);
    expect(screenName(`/somewhere/${token}`)).not.toContain(token);
    expect(screenName(`/somewhere/${token}`)).toBe("/somewhere/:token");
  });
});

describe("telemetry stack sanitization", () => {
  it("keeps frames while stripping query strings, ids and excess lines", () => {
    const token = "ef".repeat(32);
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    const stack = [
      "TypeError: boom",
      `    at sync (https://example.test/assets/index.js?token=${token}:10:20)`,
      `    at fn (https://example.test/shared-quiz/${token}#x)`,
      `    at wrapper (${uuid})`,
      ...Array.from({ length: 40 }, (_, i) => `    at frame${i} (index.js:${i}:1)`),
    ].join("\n");
    const sanitized = sanitizeTelemetryStack(stack) ?? "";
    expect(sanitized).toContain("at sync (https://example.test/assets/index.js:10:20)");
    expect(sanitized).not.toContain(token);
    expect(sanitized).not.toContain(uuid);
    expect(sanitized).not.toContain("frame30");
    expect(sanitized.split("\n").length).toBeLessThanOrEqual(24);
  });

  it("ignores non-string and empty stacks", () => {
    expect(sanitizeTelemetryStack(undefined)).toBeUndefined();
    expect(sanitizeTelemetryStack({})).toBeUndefined();
    expect(sanitizeTelemetryStack("   ")).toBeUndefined();
  });
});
