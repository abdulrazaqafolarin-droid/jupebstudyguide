import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: mocks.useAuth,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: mocks.from },
}));

import { invalidateActivationCache, useActivation } from "./useActivation";

function queryResult(result: { data: unknown; error: unknown }) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    abortSignal: () => builder,
    single: () => Promise.resolve(result),
    maybeSingle: () => Promise.resolve(result),
  };
  return builder;
}

describe("useActivation programme cache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateActivationCache("cache-user", "jupeb");
    invalidateActivationCache("cache-user", "jamb");
    mocks.useAuth.mockReturnValue({
      user: { id: "cache-user", email: "student@example.com" },
    });
  });

  it("reads a newly allocated programme trial after cache invalidation", async () => {
    let trialExpiry: string | null = null;
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return queryResult({ data: { is_admin: false }, error: null });
      }
      return queryResult({
        data: trialExpiry
          ? {
              trial_expires_at: trialExpiry,
              subscription_expires_at: null,
              subscription_duration_days: null,
            }
          : null,
        error: null,
      });
    });

    const beforeSwitch = renderHook(() => useActivation("jamb"));
    await waitFor(() => {
      expect(beforeSwitch.result.current.status.checking).toBe(false);
    });
    expect(beforeSwitch.result.current.status.trial_expires_at).toBeNull();
    beforeSwitch.unmount();

    trialExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    invalidateActivationCache("cache-user", "jamb");

    const afterSwitch = renderHook(() => useActivation("jamb"));
    await waitFor(() => {
      expect(afterSwitch.result.current.status.trial_expires_at).toBe(trialExpiry);
    });
  });
});
