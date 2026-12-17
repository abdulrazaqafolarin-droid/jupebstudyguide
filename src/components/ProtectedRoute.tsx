import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { ActivationGate } from './ActivationGate';
import { Loader2 } from 'lucide-react';
import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { isEstablishedAdminAccount } from '@/lib/adminEmail';
import { useTheme } from 'next-themes';
import { fetchOnboardingStatus, getCachedOnboardingStatus, type OnboardingStatus } from '@/lib/onboardingStatus';
import {
  getExamProgramRoute,
  isJambWorkspacePath,
  MULTI_PROGRAMME_OAUTH_PENDING_KEY,
  type ExamProgramId,
} from '@/lib/exam-program';

interface ProtectedRouteProps { children: React.ReactNode; }

function OnboardingGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  const { setTheme } = useTheme();
  const programId: ExamProgramId = isJambWorkspacePath(location.pathname) ? 'jamb' : 'jupeb';
  const route = getExamProgramRoute(programId);
  const onboardingPath = route === '/' ? '/onboarding' : `${route}/onboarding`;
  const [status, setStatus] = useState<OnboardingStatus | null>(() =>
    user ? getCachedOnboardingStatus(user.id, programId) : null,
  );
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!user) { setStatus(null); setLoadError(false); return; }
    const cached = getCachedOnboardingStatus(user.id, programId);
    if (cached) { setStatus(cached); setLoadError(false); return; }
    let cancelled = false;
    setStatus(null);
    setLoadError(false);
    const timer = window.setTimeout(() => {
      if (!cancelled) setLoadError(true);
    }, 15_000);
    fetchOnboardingStatus(user.id, programId)
      .then((next) => { if (!cancelled) { window.clearTimeout(timer); setStatus(next); } })
      .catch((error) => {
        if (cancelled) return;
        window.clearTimeout(timer);
        console.error('[onboarding] status load failed:', error);
        setLoadError(true);
      });
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [user?.id, programId, retry]);

  useEffect(() => {
    if (!user || !status?.loaded) return;
    if (localStorage.getItem('theme') != null) return;
    if (status.themePreference) setTheme(status.themePreference);
  }, [user?.id, status, setTheme]);

  const onOnboardingPage = location.pathname === onboardingPath;
  const wantsReplay = new URLSearchParams(location.search).get('replay') === '1';

  if (loadError && !status) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-3 text-center">
          <p className="font-semibold text-foreground">Couldn't load your study profile</p>
          <p className="text-sm text-muted-foreground">Check your connection and try again. Your saved study data has not been changed.</p>
          <button type="button" className="rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground" onClick={() => setRetry((value) => value + 1)}>Try again</button>
        </div>
      </div>
    );
  }
  if (!user || !status?.loaded) {
    return <div className="min-h-screen bg-background flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  }
  if (status.isAdmin) return <>{children}</>;
  if (onOnboardingPage) {
    const mayEnter = !status.completedAt || !status.finalized || wantsReplay;
    return mayEnter ? <>{children}</> : <Navigate to={route} replace />;
  }
  if (!status.completedAt) return <Navigate to={onboardingPath} replace />;
  return <>{children}</>;
}

function RequireProgrammeSelection({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  const [selected, setSelected] = useState<ExamProgramId | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let timedOut = false;
    setSelected(undefined);
    setLoadError(false);
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        timedOut = true;
        setLoadError(true);
      }
    }, 15_000);
    void (async () => {
      try {
        const { data, error } = await supabase.from('profiles')
          .select('selected_exam_program').eq('user_id', user.id).maybeSingle();
        if (cancelled || timedOut) return;
        if (error) { setLoadError(true); return; }

        let value = data?.selected_exam_program;
        let oauthChoicePending = false;
        try {
          oauthChoicePending = window.sessionStorage.getItem(MULTI_PROGRAMME_OAUTH_PENDING_KEY) === '1';
        } catch {
          oauthChoicePending = false;
        }

        // New Google accounts are created by the legacy trigger because
        // Supabase OAuth has no signup metadata option. A protected, read-only
        // RPC distinguishes that untouched first-login trial from returning
        // users who should keep their saved programme.
        if (oauthChoicePending && value === 'jupeb') {
          const { data: selectionData, error: selectionError } = await supabase.rpc(
            'should_offer_multi_programme_oauth_selection'
          );
          if (cancelled || timedOut) return;
          if (selectionError) { setLoadError(true); return; }
          const result = selectionData as { selection_required?: boolean } | null;
          if (result?.selection_required === true) value = null;
        }

        try {
          window.sessionStorage.removeItem(MULTI_PROGRAMME_OAUTH_PENDING_KEY);
        } catch {
          // Selection is already resolved; a blocked session store is harmless.
        }

        setSelected(value === 'jamb' || value === 'jupeb' ? value : null);
      } catch {
        if (!cancelled && !timedOut) setLoadError(true);
      } finally {
        window.clearTimeout(timer);
      }
    })();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [user?.id, retry]);

  if (loadError) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="max-w-sm space-y-3 text-center">
          <p className="font-semibold">Couldn't load your selected programme</p>
          <p className="text-sm text-muted-foreground">Check your connection and try again.</p>
          <button className="rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground" onClick={() => setRetry((value) => value + 1)}>Retry</button>
        </div>
      </div>
    );
  }
  if (selected === undefined) return <div className="min-h-screen bg-background flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (!selected) return <Navigate to="/onboarding/program" replace state={{ from: location.pathname }} />;
  if (location.pathname === '/' && selected === 'jamb') return <Navigate to="/jamb" replace />;
  return <>{children}</>;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { user, loading } = useAuth();
  const location = useLocation();
  const programId: ExamProgramId = isJambWorkspacePath(location.pathname) ? 'jamb' : 'jupeb';
  useEffect(() => {
    if (!user?.id) return;
    void fetchOnboardingStatus(user.id, programId).catch(() => {});
  }, [user?.id, programId]);

  if (loading) return <div className="min-h-screen bg-background flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (!user) return <Navigate to="/auth" replace />;

  return (
    <RequireProgrammeSelection>
      <ActivationGate programId={programId}>
        <OnboardingGuard>{children}</OnboardingGuard>
      </ActivationGate>
    </RequireProgrammeSelection>
  );
};

export function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const [checking, setChecking] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setIsAdmin(false);
    if (!user) {
      setChecking(false);
      return () => { cancelled = true; };
    }

    setChecking(true);
    // A profile flag alone must never confer global administrator access.
    if (!isEstablishedAdminAccount(user.email)) {
      setChecking(false);
      return () => { cancelled = true; };
    }

    void (async () => {
      try {
        const { data, error } = await supabase.from('profiles')
          .select('is_admin')
          .eq('user_id', user.id)
          .single();
        if (cancelled) return;
        if (error) console.error('Admin check failed:', error.message);
        setIsAdmin(isEstablishedAdminAccount(user.email) && data?.is_admin === true);
      } catch (error) {
        if (!cancelled) {
          console.error('Admin check error:', error);
          setIsAdmin(false);
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();

    return () => { cancelled = true; };
  }, [user?.id, user?.email]);

  if (loading || checking) return <div className="min-h-screen bg-background flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (!user) return <Navigate to="/auth" replace />;
  if (!isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default ProtectedRoute;
