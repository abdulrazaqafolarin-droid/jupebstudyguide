import { describe, expect, it } from "vitest";
import { isEstablishedAdminAccount } from "./adminEmail";

describe("isEstablishedAdminAccount", () => {
  it("matches the configured administrator email case-insensitively", () => {
    expect(isEstablishedAdminAccount(" OWNER@EXAMPLE.COM ", "owner@example.com")).toBe(true);
  });

  it("does not grant administrator access to another account", () => {
    expect(isEstablishedAdminAccount("student@example.com", "owner@example.com")).toBe(false);
  });

  it("fails closed when no administrator email is configured", () => {
    expect(isEstablishedAdminAccount("admin@example.com", "")).toBe(false);
  });
});
