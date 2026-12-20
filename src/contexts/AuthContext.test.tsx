import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
  getPlatform: vi.fn(),
  browserOpen: vi.fn(),
  supabase: {
    auth: {
      onAuthStateChange: vi.fn(),
      getSession: vi.fn(),
      signInWithOAuth: vi.fn(),
      signOut: vi.fn(),
      refreshSession: vi.fn(),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(),
      },
    },
    functions: {
      invoke: vi.fn(),
    },
    realtime: {
      setAuth: vi.fn(),
    },
  },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: mocks.supabase,
}));

vi.mock("@capacitor/browser", () => ({
  Browser: {
    open: mocks.browserOpen,
    close: vi.fn(),
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: mocks.getPlatform,
  },
}));

import { AuthProvider, useAuth } from "./AuthContext";

describe("Google OAuth platform handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.getPlatform.mockReturnValue("ios");
    mocks.browserOpen.mockResolvedValue(undefined);
    mocks.supabase.auth.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
    mocks.supabase.auth.getSession.mockResolvedValue({
      data: { session: null },
    });
    mocks.supabase.auth.signInWithOAuth.mockResolvedValue({
      data: { url: "https://project.supabase.co/auth/v1/authorize?provider=google" },
      error: null,
    });
    mocks.supabase.auth.signOut.mockResolvedValue({ error: null });
    mocks.supabase.auth.refreshSession.mockResolvedValue({
      data: { session: null, user: null },
      error: null,
    });
    mocks.supabase.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal1", nextLevel: "aal1" },
      error: null,
    });
    mocks.supabase.functions.invoke.mockResolvedValue({
      data: { success: true },
      error: null,
    });
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("opens the Supabase authorization URL in the native iOS browser and uses the app callback", async () => {
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    let outcome: { error: Error | null } | undefined;
    await act(async () => {
      outcome = await result.current.signInWithGoogle();
    });

    expect(outcome?.error).toBeNull();
    expect(mocks.supabase.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "com.jupeb.master://auth",
        skipBrowserRedirect: true,
        queryParams: { prompt: "select_account" },
      },
    });
    expect(mocks.browserOpen).toHaveBeenCalledWith({
      url: "https://project.supabase.co/auth/v1/authorize?provider=google",
    });
  });

  it("opens Google OAuth in the native Android browser and uses the app callback", async () => {
    mocks.getPlatform.mockReturnValue("android");
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    let outcome: { error: Error | null } | undefined;
    await act(async () => {
      outcome = await result.current.signInWithGoogle();
    });

    expect(outcome?.error).toBeNull();
    expect(mocks.supabase.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "com.jupeb.master://auth",
        skipBrowserRedirect: true,
        queryParams: { prompt: "select_account" },
      },
    });
    expect(mocks.browserOpen).toHaveBeenCalledWith({
      url: "https://project.supabase.co/auth/v1/authorize?provider=google",
    });
  });

  it("keeps the standard browser OAuth redirect for web users", async () => {
    mocks.getPlatform.mockReturnValue("web");
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    let outcome: { error: Error | null } | undefined;
    await act(async () => {
      outcome = await result.current.signInWithGoogle();
    });

    expect(outcome?.error).toBeNull();
    expect(mocks.supabase.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: window.location.origin,
        skipBrowserRedirect: false,
        queryParams: { prompt: "select_account" },
      },
    });
    expect(mocks.browserOpen).not.toHaveBeenCalled();
  });

  it("preserves the requested internal page in the browser OAuth callback", async () => {
    mocks.getPlatform.mockReturnValue("web");
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    let outcome: { error: Error | null } | undefined;
    await act(async () => {
      outcome = await result.current.signInWithGoogle("/past-questions?subject=physics");
    });

    expect(outcome?.error).toBeNull();
    expect(mocks.supabase.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: new URL("/past-questions?subject=physics", window.location.origin).toString(),
        skipBrowserRedirect: false,
        queryParams: { prompt: "select_account" },
      },
    });
    expect(mocks.browserOpen).not.toHaveBeenCalled();
  });

  it("returns a useful error when the provider does not return an authorization URL", async () => {
    mocks.supabase.auth.signInWithOAuth.mockResolvedValue({
      data: { url: null },
      error: null,
    });
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    let outcome: { error: Error | null } | undefined;
    await act(async () => {
      outcome = await result.current.signInWithGoogle();
    });

    expect(outcome?.error).toBeInstanceOf(Error);
    expect(outcome?.error?.message).toContain("did not return an authorization URL");
    expect(mocks.browserOpen).not.toHaveBeenCalled();
  });

  it("surfaces provider errors without opening a browser", async () => {
    mocks.supabase.auth.signInWithOAuth.mockResolvedValue({
      data: { url: null },
      error: new Error("Google provider is not enabled"),
    });
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    let outcome: { error: Error | null } | undefined;
    await act(async () => {
      outcome = await result.current.signInWithGoogle();
    });

    expect(outcome?.error?.message).toBe("Google provider is not enabled");
    expect(mocks.browserOpen).not.toHaveBeenCalled();
  });
});

function makeSession(accessToken = "access-token-1") {
  return {
    access_token: accessToken,
    refresh_token: "refresh-token-1",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "user-1", email: "student@example.com" },
  } as unknown as Session;
}

function invokeError(status: number) {
  return { context: { status } as Response };
}

describe("Auth session persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.getPlatform.mockReturnValue("web");
    mocks.browserOpen.mockResolvedValue(undefined);
    mocks.supabase.auth.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
    mocks.supabase.auth.getSession.mockResolvedValue({ data: { session: null } });
    mocks.supabase.auth.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: null });
    mocks.supabase.auth.signOut.mockResolvedValue({ error: null });
    mocks.supabase.auth.refreshSession.mockResolvedValue({
      data: { session: null, user: null },
      error: null,
    });
    mocks.supabase.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal1", nextLevel: "aal1" },
      error: null,
    });
    mocks.supabase.functions.invoke.mockResolvedValue({
      data: { success: true },
      error: null,
    });
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("keeps a persisted session when the initial refresh fails transiently", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
    const stored = makeSession("persisted-token");
    window.localStorage.setItem("sb-project-auth-token", JSON.stringify(stored));
    mocks.supabase.auth.getSession.mockResolvedValue({
      data: { session: null },
      error: { name: "AuthRetryableFetchError", status: 0, message: "network down" },
    });

    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.id).toBe("user-1");
    expect(result.current.session?.access_token).toBe("persisted-token");
    expect(mocks.supabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("ignores a null INITIAL_SESSION event after getSession restored the session", async () => {
    let authCallback: ((event: string, session: Session | null) => Promise<void>) | undefined;
    mocks.supabase.auth.onAuthStateChange.mockImplementation((callback) => {
      authCallback = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    const restored = makeSession("restored-token");
    mocks.supabase.auth.getSession.mockResolvedValue({ data: { session: restored } });

    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.session?.access_token).toBe("restored-token");

    await act(async () => {
      await authCallback?.("INITIAL_SESSION", null);
    });

    expect(result.current.user?.id).toBe("user-1");
    expect(result.current.session?.access_token).toBe("restored-token");
  });

  it("refreshes and retries once before signing out on a device-check 401", async () => {
    const oldSession = makeSession("old-token");
    const newSession = makeSession("fresh-token");
    mocks.supabase.auth.getSession.mockResolvedValue({ data: { session: oldSession } });
    mocks.supabase.functions.invoke
      .mockResolvedValueOnce({ data: null, error: invokeError(401) })
      .mockResolvedValueOnce({ data: { success: true }, error: null });
    mocks.supabase.auth.refreshSession.mockResolvedValue({
      data: { session: newSession, user: newSession.user },
      error: null,
    });

    renderHook(() => useAuth(), { wrapper: AuthProvider });

    await waitFor(() => expect(mocks.supabase.functions.invoke).toHaveBeenCalledTimes(2));
    expect(mocks.supabase.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(mocks.supabase.functions.invoke.mock.calls[1][1]).toMatchObject({
      headers: { Authorization: "Bearer fresh-token" },
    });
    expect(mocks.supabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("signs out locally when a refreshed session is still rejected as displaced", async () => {
    const oldSession = makeSession("old-token");
    const newSession = makeSession("fresh-token");
    mocks.supabase.auth.getSession.mockResolvedValue({ data: { session: oldSession } });
    mocks.supabase.functions.invoke.mockResolvedValue({ data: null, error: invokeError(401) });
    mocks.supabase.auth.refreshSession.mockResolvedValue({
      data: { session: newSession, user: newSession.user },
      error: null,
    });

    renderHook(() => useAuth(), { wrapper: AuthProvider });

    await waitFor(() =>
      expect(mocks.supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" })
    );
  });

  it("does not sign out on a transient 503 from device verification", async () => {
    const current = makeSession("current-token");
    mocks.supabase.auth.getSession.mockResolvedValue({ data: { session: current } });
    mocks.supabase.functions.invoke.mockResolvedValue({
      data: null,
      error: invokeError(503),
    });

    renderHook(() => useAuth(), { wrapper: AuthProvider });

    await waitFor(() => expect(mocks.supabase.functions.invoke).toHaveBeenCalledTimes(1));
    expect(mocks.supabase.auth.refreshSession).not.toHaveBeenCalled();
    expect(mocks.supabase.auth.signOut).not.toHaveBeenCalled();
  });
});
