import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { Browser } from '@capacitor/browser';
import { supabase } from '@/integrations/supabase/client';
import { User, Session } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { NATIVE_AUTH_REDIRECT_URI } from '@/lib/native-app-config';
import { MULTI_PROGRAMME_OAUTH_PENDING_KEY } from '@/lib/exam-program';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  signUp: (email: string, password: string, redirectPath?: string) => Promise<{ error: Error | null; needsEmailConfirmation?: boolean }>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null; needsMfa?: boolean }>;
  verifyMfa: (code: string) => Promise<{ error: Error | null }>;
  signInWithGoogle: (redirectPath?: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: Error | null }>;
  updatePassword: (password: string) => Promise<{ error: Error | null }>;
  deleteAccount: () => Promise<{ error: Error | null }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function isRetryableAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; status?: unknown };
  if (candidate.name === "AuthRetryableFetchError") return true;
  return typeof candidate.status === "number"
    && (candidate.status === 0 || candidate.status === 429 || candidate.status >= 500);
}

/**
 * Supabase keeps the persisted session in localStorage while a token refresh
 * fails transiently (offline launch, flaky mobile network, auth timeout). Read
 * that snapshot so a temporary network failure cannot turn into a logout.
 */
function readPersistedSession(): Session | null {
  try {
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    if (!supabaseUrl) return null;
    const projectRef = new URL(supabaseUrl).hostname.split(".")[0];
    if (!projectRef) return null;
    const raw = window.localStorage.getItem(`sb-${projectRef}-auth-token`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Session> | null;
    if (!parsed?.access_token || !parsed?.user) return null;
    return parsed as Session;
  } catch {
    return null;
  }
}

const AUTH_REQUEST_TIMEOUT_MS = 15_000;

function applyRealtimeAuth(token: string | null): void {
  try {
    void Promise.resolve(supabase.realtime.setAuth(token)).catch((error) => {
      console.warn("[auth] realtime auth update failed", error);
    });
  } catch (error) {
    console.warn("[auth] realtime auth update failed", error);
  }
}

function withAuthRequestTimeout<T>(request: PromiseLike<T>, action: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`${action} timed out. Check your connection and try again.`));
    }, AUTH_REQUEST_TIMEOUT_MS);
    Promise.resolve(request).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        reject(error);
      },
    );
  });
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const applySession = (nextSession: Session | null) => {
      if (!active) return;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      // Set Realtime auth token so channels can connect
      if (nextSession?.access_token) {
        applyRealtimeAuth(nextSession.access_token);
      } else {
        applyRealtimeAuth(null);
      }
    };

    // Set up auth state listener BEFORE getting session. INITIAL_SESSION is
    // resolved by getSession() below because the event can fire with null
    // before the persisted session has been restored.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, nextSession) => {
        if (event === 'INITIAL_SESSION') return;
        applySession(nextSession);
        setLoading(false);
      }
    );

    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const restoreSession = async () => {
      try {
        const { data: { session: restored }, error } = await supabase.auth.getSession();
        if (restored) {
          applySession(restored);
        } else if (error && isRetryableAuthError(error)) {
          // Keep the signed-in shell visible while Supabase retries the token
          // refresh. Its own auth listener still emits SIGNED_OUT if the
          // refresh token is genuinely invalid.
          if (!timedOut) {
            const stored = readPersistedSession();
            if (stored) applySession(stored);
            else applySession(null);
          }
        } else if (!timedOut) {
          applySession(null);
        }
      } catch (err) {
        if (isRetryableAuthError(err)) {
          if (!timedOut) {
            const stored = readPersistedSession();
            if (stored) applySession(stored);
            else applySession(null);
          }
        } else {
          console.error('Failed to restore auth session:', err);
          if (!timedOut) applySession(null);
        }
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
        if (active) setLoading(false);
      }
    };

    void restoreSession();

    // authAwareFetch bounds Supabase Auth calls at 15s. This outer guard only
    // exists for a stalled lock/initialization: prefer the persisted session
    // over dropping the student on the login screen.
    timeoutId = setTimeout(() => {
      if (!active) return;
      timedOut = true;
      const stored = readPersistedSession();
      if (stored) applySession(stored);
      setLoading(false);
    }, 20_000);

    return () => {
      active = false;
      subscription.unsubscribe();
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    };
  }, []);

  // Poll the server-side session record so a device that was displaced by a
  // later login is signed out locally, even while its cached access JWT remains
  // within its normal expiry window.
  useEffect(() => {
    const accessToken = session?.access_token;
    if (!accessToken) return;

    let cancelled = false;
    let inFlight = false;
    const checkDeviceSession = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        // Do not revoke another device while this sign-in is still waiting for
        // its required second factor. The same polling check becomes active as
        // soon as the user completes MFA (AAL2).
        const { data: assurance, error: assuranceError } =
          await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (cancelled || assuranceError) {
          if (assuranceError) console.warn("[auth] could not verify MFA level before device handoff");
          return;
        }
        if (assurance?.nextLevel === "aal2" && assurance.currentLevel !== "aal2") return;

        // Always resolve the latest session right before calling the function.
        // The effect's captured token can be stale after the app was
        // backgrounded and the access token expired; Supabase refreshes it on
        // resume, and sending the old JWT here would cause a false 401/logout.
        const { data: { session: currentSession }, error: currentSessionError } =
          await supabase.auth.getSession();
        if (cancelled) return;
        const currentToken = currentSession?.access_token;
        if (currentSessionError || !currentToken) {
          if (currentSessionError) {
            console.warn("[auth] could not refresh session before device check", currentSessionError);
          }
          return;
        }

        let { error } = await supabase.functions.invoke("enforce-single-session", {
          headers: { Authorization: `Bearer ${currentToken}` },
        });
        if (cancelled || !error) return;

        let response = (error as { context?: Response }).context;
        if (response?.status === 401) {
          // The access token may have expired between getSession() and the
          // edge function's getUser() check. Refresh once and retry before
          // treating the session as displaced.
          const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
          if (cancelled) return;
          const refreshedToken = refreshed.session?.access_token;
          if (!refreshError && refreshedToken) {
            const retry = await supabase.functions.invoke("enforce-single-session", {
              headers: { Authorization: `Bearer ${refreshedToken}` },
            });
            if (cancelled || !retry.error) return;
            error = retry.error;
            response = (error as { context?: Response }).context;
          } else {
            // auth-js clears the local session and emits SIGNED_OUT when the
            // refresh token is definitively invalid. A transient refresh error
            // is not proof of displacement, so never force a local sign-out.
            if (refreshError) {
              console.warn("[auth] session refresh failed during device verification", refreshError);
            }
            return;
          }
        }

        if (cancelled) return;
        if (response?.status === 401) {
          await supabase.auth.signOut({ scope: "local" });
          return;
        }
        console.warn("[auth] temporary device-session verification failure", error);
      } catch (err) {
        console.warn("[auth] device-session verification error", err);
      } finally {
        inFlight = false;
      }
    };

    const handleResume = () => { void checkDeviceSession(); };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void checkDeviceSession();
    };

    // Five-minute heartbeat (plus focus/visibility checks above) keeps a
    // displaced-device sign-out prompt timely without issuing ~500 session
    // function calls per second at 10k concurrent tabs. RLS enforces the
    // active-session check on every data request regardless.
    void checkDeviceSession();
    const intervalId = window.setInterval(() => { void checkDeviceSession(); }, 300_000);
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [session?.access_token]);

  const signUp = async (email: string, password: string, redirectPath = '/') => {
    const safeRedirectPath = redirectPath.startsWith('/') && !redirectPath.startsWith('//')
      ? redirectPath
      : '/';
    const nativeRedirectUrl = new URL(NATIVE_AUTH_REDIRECT_URI);
    if (safeRedirectPath !== '/') {
      nativeRedirectUrl.searchParams.set('returnTo', safeRedirectPath);
    }
    const redirectTo = Capacitor.isNativePlatform()
      ? nativeRedirectUrl.toString()
      : safeRedirectPath === '/'
        ? window.location.origin
        : new URL(safeRedirectPath, window.location.origin).toString();

    try {
      const { data, error } = await supabase.functions.invoke('secure-signup', {
        body: {
          email: email.trim().toLowerCase(),
          password,
          redirectTo,
        },
        timeout: AUTH_REQUEST_TIMEOUT_MS,
      });
      if (error) {
        const context = (error as { context?: Response }).context;
        let message = 'Could not create your account. Please try again.';
        if (context) {
          try {
            const body = await context.clone().json();
            if (typeof body?.error === 'string') message = body.error;
          } catch { /* retain safe fallback */ }
        }
        return { error: new Error(message), needsEmailConfirmation: false };
      }
      if (data?.access_token && data?.refresh_token) {
        const { error: sessionError } = await withAuthRequestTimeout(
          supabase.auth.setSession({
            access_token: data.access_token,
            refresh_token: data.refresh_token,
          }),
          "Completing sign up",
        );
        if (sessionError) return { error: sessionError, needsEmailConfirmation: false };
        return { error: null, needsEmailConfirmation: false };
      }
      return { error: null, needsEmailConfirmation: true };
    } catch (error) {
      return { error: error as Error, needsEmailConfirmation: false };
    }
  };

  const signInWithGoogle = async (redirectPath = '/') => {
    const isNativePlatform = Capacitor.getPlatform() !== 'web';
    // OAuth cannot attach raw_user_meta_data before the auth trigger runs.
    // Mark this session so the protected entry route can safely recognise a
    // brand-new legacy-defaulted OAuth signup and offer programme selection.
    try {
      window.sessionStorage.setItem(MULTI_PROGRAMME_OAUTH_PENDING_KEY, '1');
    } catch {
      // The email/password signup path still carries the trigger metadata.
    }
    const safeRedirectPath = redirectPath.startsWith('/') && !redirectPath.startsWith('//')
      ? redirectPath
      : '/';
    try {
      const { data, error } = await withAuthRequestTimeout(
        supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            // Native Android and iOS return through the registered app URL scheme.
            // Browser OAuth returns to the original protected page after session exchange.
            redirectTo: isNativePlatform
              ? (() => {
                  const nativeRedirectUrl = new URL(NATIVE_AUTH_REDIRECT_URI);
                  if (safeRedirectPath !== '/') {
                    nativeRedirectUrl.searchParams.set('returnTo', safeRedirectPath);
                  }
                  return nativeRedirectUrl.toString();
                })()
              : safeRedirectPath === '/'
                ? window.location.origin
                : new URL(safeRedirectPath, window.location.origin).toString(),
            skipBrowserRedirect: isNativePlatform,
            queryParams: { prompt: 'select_account' },
          },
        }),
        'Starting Google sign in',
      );
      if (error) {
        try { window.sessionStorage.removeItem(MULTI_PROGRAMME_OAUTH_PENDING_KEY); } catch { /* optional storage */ }
        return { error };
      }
      if (isNativePlatform) {
        if (!data.url) {
          try { window.sessionStorage.removeItem(MULTI_PROGRAMME_OAUTH_PENDING_KEY); } catch { /* optional storage */ }
          return { error: new Error('Google sign-in did not return an authorization URL.') };
        }
        await Browser.open({ url: data.url });
      }
      return { error: null };
    } catch (error) {
      try { window.sessionStorage.removeItem(MULTI_PROGRAMME_OAUTH_PENDING_KEY); } catch { /* optional storage */ }
      return { error: error as Error };
    }
  };

  const signIn = async (email: string, password: string) => {
    try {
      const { data: loginData, error: loginError } = await supabase.functions.invoke('secure-login', {
        body: { email, password },
        timeout: AUTH_REQUEST_TIMEOUT_MS,
      });
      if (loginError) {
        const context = (loginError as { context?: Response }).context;
        let message = 'Unable to sign in. Please try again.';
        if (context) {
          try {
            const body = await context.clone().json();
            if (typeof body?.error === 'string') message = body.error;
          } catch { /* retain safe fallback */ }
        }
        return { error: new Error(message), needsMfa: false };
      }
      if (!loginData?.access_token || !loginData?.refresh_token) {
        return { error: new Error(typeof loginData?.error === 'string' ? loginData.error : 'Login response was incomplete.'), needsMfa: false };
      }
      const { data, error } = await withAuthRequestTimeout(
        supabase.auth.setSession({
          access_token: loginData.access_token,
          refresh_token: loginData.refresh_token,
        }),
        "Completing sign in",
      );
      if (error) return { error, needsMfa: false };
      if (data.session?.access_token) {
        applyRealtimeAuth(data.session.access_token);
      }
      const { data: aal } = await withAuthRequestTimeout(
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        "Checking two-factor authentication",
      );
      if (aal && aal.nextLevel === 'aal2' && aal.currentLevel === 'aal1') {
        return { error: null, needsMfa: true };
      }
      return { error: null, needsMfa: false };
    } catch (error) {
      return { error: error as Error, needsMfa: false };
    }
  };

  const verifyMfa = async (code: string) => {
    try {
      const { data: factors } = await withAuthRequestTimeout(
        supabase.auth.mfa.listFactors(),
        "Checking your authenticator",
      );
      const totpFactor = factors?.all.find(f => f.factor_type === 'totp' && f.status === 'verified');
      if (!totpFactor) return { error: new Error('No verified TOTP factor found') };
      const { data: challenge, error: challengeError } = await withAuthRequestTimeout(
        supabase.auth.mfa.challenge({ factorId: totpFactor.id }),
        "Requesting two-factor challenge",
      );
      if (challengeError) return { error: challengeError };
      const { error: verifyError } = await withAuthRequestTimeout(
        supabase.auth.mfa.verify({
          factorId: totpFactor.id,
          challengeId: challenge.id,
          code,
        }),
        "Verifying two-factor code",
      );
      if (verifyError) return { error: verifyError };
      return { error: null };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const signOut = async () => {
    try {
      await supabase.auth.signOut();
    } catch (error) {
      console.error("Sign out error:", error);
      setUser(null);
      setSession(null);
    }
  };

  const resetPassword = async (email: string) => {
    try {
      const { error } = await withAuthRequestTimeout(
        supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
          redirectTo: Capacitor.isNativePlatform()
            ? `${NATIVE_AUTH_REDIRECT_URI}?flow=recovery`
            : `${window.location.origin}/auth?flow=recovery`,
        }),
        "Sending password reset email",
      );
      return { error };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const updatePassword = async (password: string) => {
    try {
      const { error } = await withAuthRequestTimeout(
        supabase.auth.updateUser({ password }),
        "Updating password",
      );
      return { error };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const deleteAccount = async () => {
    try {
      const { error } = await supabase.rpc('delete_my_account');
      if (error) return { error };
      await supabase.auth.signOut();
      return { error: null };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const value = {
    user,
    session,
    loading,
    signUp,
    signIn,
    verifyMfa,
    signInWithGoogle,
    signOut,
    resetPassword,
    updatePassword,
    deleteAccount,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
