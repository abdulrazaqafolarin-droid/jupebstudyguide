import { describe, expect, it } from "vitest";
import { screenName } from "./telemetry";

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
