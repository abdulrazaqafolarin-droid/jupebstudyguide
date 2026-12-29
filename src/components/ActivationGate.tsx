import { useState, useCallback, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useActivation, invalidateActivationCache } from "@/hooks/useActivation";
import { canAccessStudyContent } from "@/lib/activation-status";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { GraduationCap, Key, CheckCircle, Loader2, AlertCircle, LogOut, Mail, MessageCircle, DollarSign, Clock, Sparkles } from "lucide-react";
import { ADMIN_EMAIL } from "@/lib/adminEmail";
import rutexLogo from "@/assets/rutex-logo.jpg";
import { toast } from "sonner";
import { friendlyErrorMessage } from "@/lib/user-facing-error";
import { formatTrialCountdown } from "@/lib/trial-countdown";
import { supabase } from "@/integrations/supabase/client";
import { getExamProgramRoute, getWorkspacePath } from "@/lib/exam-program";
import { SubscriptionPlans } from "@/components/subscription/SubscriptionPlans";
import type { ExamProgramId } from "@/lib/exam-program";

interface ActivationGateProps {
  children: React.ReactNode;
  programId?: ExamProgramId;
}

export const ActivationGate = ({ children, programId = "jupeb" }: ActivationGateProps) => {
  const programLabel = programId === "jamb" ? "JAMB / UTME" : "JUPEB";
  const { status, validateCode, validating, error, refreshStatus } = useActivation(programId);
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [showActivationEntry, setShowActivationEntry] = useState(false);
  const [activationCode, setActivationCode] = useState("");
  const trialExpiresAt = status.trial_expires_at ? Date.parse(status.trial_expires_at) : Number.NaN;
  const subscriptionExpiresAt = status.subscription_expires_at
    ? Date.parse(status.subscription_expires_at)
    : Number.NaN;

  const subscriptionActive = Number.isFinite(subscriptionExpiresAt) && subscriptionExpiresAt > clockNow;
  const trialActive = Number.isFinite(trialExpiresAt) && trialExpiresAt > clockNow;
  const activeExpiry = subscriptionActive ? subscriptionExpiresAt : trialExpiresAt;

  // Keep both the one-day trial and paid-term countdowns live at second
  // resolution. The timer is shared so paid plans do not silently stop ticking
  // when there is no trial expiry on the account.
  useEffect(() => {
    if (!Number.isFinite(activeExpiry) || activeExpiry <= Date.now()) return;
    const tick = () => setClockNow(Date.now());
    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [activeExpiry]);

  const hasStudyAccess = canAccessStudyContent(status, clockNow);

  const handleTrialActivation = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = activationCode.trim().toUpperCase();
    if (normalized.length !== 14 || validating) return;

    const result = await validateCode(normalized);
    if (result.success) {
      setActivationCode("");
      setShowActivationEntry(false);
      await refreshStatus();
      toast.success(`${programLabel} activated with the ${result.plan_type || "subscription"} plan.`);
    }
  }, [activationCode, validating, validateCode, refreshStatus, programLabel]);

  if (status.checking) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-8 h-8 animate-spin text-primary mx-auto mb-4" />
          <p className="text-muted-foreground">Checking activation...</p>
        </div>
      </div>
    );
  }

  if (status.check_error && !hasStudyAccess) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <Card className="w-full max-w-md border-border/50 shadow-xl">
          <CardHeader className="text-center">
            <AlertCircle className="mx-auto h-9 w-9 text-muted-foreground" />
            <CardTitle>Couldn't verify your account</CardTitle>
            <CardDescription>
              The activation service could not be reached. This does not mean your account is inactive, and your saved study data has not been changed.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Button
              type="button"
              className="w-full"
              onClick={() => { void refreshStatus(); }}
              disabled={status.checking}
            >
              {status.checking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {status.checking ? "Checking…" : "Retry verification"}
            </Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => { void signOut(); }}>
              Sign out
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (hasStudyAccess) {
    return (
      <div className="activation-gate-shell min-h-[100dvh] w-full bg-background">
        <AnimatePresence initial={false}>
          {(subscriptionActive || trialActive) && !status.is_admin && (
            <motion.div
              key="access-status-banner"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{
                height: { duration: 0.22, ease: [0.23, 1, 0.32, 1] },
                opacity: { duration: 0.16, ease: "easeOut" },
              }}
              className="activation-status-dock overflow-hidden"
            >
              <div className="px-2 pb-1 pt-1.5 sm:px-3 sm:pb-1.5 sm:pt-2">
                <div
                  role="group"
                  aria-label={subscriptionActive ? "Subscription status" : "Free trial status"}
                  aria-live="off"
                  className="activation-status-glass mx-auto flex w-full max-w-3xl items-center gap-1.5 rounded-[1.35rem] px-2 py-1.5 sm:gap-3 sm:px-3.5 sm:py-2"
                >
                  <span
                    aria-hidden="true"
                    className="stream-glass-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-primary min-[350px]:h-7 min-[350px]:w-7 sm:h-8 sm:w-8"
                  >
                    <Clock className="h-3 w-3 min-[350px]:h-3.5 min-[350px]:w-3.5 sm:h-4 sm:w-4" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-primary">
                      <span className="sm:hidden">
                        {subscriptionActive ? "Plan active" : "Trial active"}
                      </span>
                      <span className="hidden sm:inline">
                        {subscriptionActive
                          ? (status.subscription_duration_days
                            ? status.subscription_duration_days + "-day subscription active"
                            : "Paid subscription active")
                          : "1-day free trial active"}
                      </span>
                    </p>
                    <p className="truncate font-mono text-[10px] font-medium tabular-nums text-foreground/85 min-[350px]:text-[11px] sm:text-xs" aria-live="off">
                      {formatTrialCountdown(activeExpiry - clockNow)} remaining
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label="View plans"
                      className="h-8 shrink-0 rounded-full border-white/15 bg-white/[0.06] px-1.5 text-[10px] text-foreground shadow-none hover:translate-y-0 hover:border-white/25 hover:bg-white/[0.12] hover:text-foreground min-[350px]:px-2 min-[350px]:text-[11px] sm:gap-1.5 sm:px-3 sm:text-xs"
                      onClick={() => navigate(`${getWorkspacePath("/profile", programId)}#subscription-plans`)}
                    >
                      <Sparkles className="hidden h-3 w-3 sm:block" />
                      <span className="sm:hidden">Plans</span>
                      <span className="hidden sm:inline">View plans</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      aria-label={subscriptionActive ? "Add Time" : "Activate Now"}
                      className="h-8 shrink-0 rounded-full px-1.5 text-[10px] shadow-[0_6px_16px_-8px_hsl(var(--primary)/0.9)] hover:translate-y-0 min-[350px]:px-2 min-[350px]:text-[11px] sm:gap-1.5 sm:px-3 sm:text-xs"
                      onClick={() => setShowActivationEntry((open) => !open)}
                      aria-expanded={showActivationEntry}
                      aria-controls="trial-activation-entry"
                    >
                      <Key className="hidden h-3 w-3 sm:block" />
                      <span className="sm:hidden">{subscriptionActive ? "Add time" : "Activate"}</span>
                      <span className="hidden sm:inline">{subscriptionActive ? "Add Time" : "Activate Now"}</span>
                    </Button>
                  </div>
                </div>

                {showActivationEntry && (
                  <div
                    id="trial-activation-entry"
                    className="activation-status-glass mx-auto mt-2 max-w-3xl rounded-2xl p-3 text-left sm:p-4"
                  >
                    <form onSubmit={handleTrialActivation} className="mx-auto flex max-w-2xl flex-col gap-2 sm:flex-row sm:items-end">
                      <div className="min-w-0 flex-1 space-y-1">
                        <label htmlFor="trial-activation-code" className="text-xs font-medium text-foreground">
                          Enter your activation code
                        </label>
                        <Input
                          id="trial-activation-code"
                          value={activationCode}
                          onChange={(event) => setActivationCode(event.target.value.toUpperCase())}
                          placeholder="XXXX-XXXX-XXXX"
                          maxLength={14}
                          autoComplete="off"
                          disabled={validating}
                          className="h-10 font-mono tracking-widest uppercase"
                        />
                        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button type="submit" size="sm" className="h-10 rounded-full" disabled={activationCode.trim().length !== 14 || validating}>
                          {validating ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Key className="mr-1.5 h-4 w-4" />}
                          {validating ? "Checking…" : "Activate Now"}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="h-10 rounded-full" onClick={() => setShowActivationEntry(false)}>
                          Later
                        </Button>
                      </div>
                    </form>
                    <p className="mx-auto mt-2 max-w-2xl text-[11px] text-muted-foreground">
                      Your current access remains active while you enter a code. You can keep studying if you close this panel.
                    </p>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="activation-gate-content min-w-0 w-full bg-background">
          {children}
        </div>
      </div>
    );
  }

  return <ActivationScreen email={user?.email || ""} onSignOut={signOut} programId={programId} />;
};

const ADMIN_WHATSAPP = ["2348124504552", "2347043353166"];

const ActivationScreen = ({ email, onSignOut, programId }: { email: string; onSignOut: () => void; programId: ExamProgramId }) => {
  const programLabel = programId === "jamb" ? "JAMB / UTME" : "JUPEB";
  const otherProgramId: ExamProgramId = programId === "jamb" ? "jupeb" : "jamb";
  const otherProgramLabel = otherProgramId === "jamb" ? "JAMB / UTME" : "JUPEB";
  const navigate = useNavigate();
  const [switching, setSwitching] = useState(false);
  const [code, setCode] = useState("");
  const [showSuccess, setShowSuccess] = useState(false);
  const [planType, setPlanType] = useState("");
  const { validateCode, validating, error } = useActivation(programId);
  const { user } = useAuth();

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = code.trim().toUpperCase();
    if (!normalized) return;

    const result = await validateCode(normalized);
    if (result.success) {
      setPlanType(result.plan_type || "basic");
      setShowSuccess(true);
      setTimeout(() => {
        window.location.reload();
      }, 2000);
    }
  }, [code, validateCode]);

  const handleSwitchProgramme = useCallback(async () => {
    if (switching) return;
    setSwitching(true);
    const { data, error: switchError } = await supabase.rpc("select_exam_program", {
      p_exam_program_id: otherProgramId,
    });
    const result = data as { success?: boolean } | null;
    if (switchError || !result?.success) {
      toast.error(friendlyErrorMessage(switchError, "Could not switch programmes. Please try again."));
      setSwitching(false);
      return;
    }
    if (user?.id) invalidateActivationCache(user.id, otherProgramId);
    navigate(getExamProgramRoute(otherProgramId), { replace: true });
  }, [switching, otherProgramId, navigate, user?.id]);

  const handlePaste = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      setCode(text.trim().toUpperCase());
    } catch {
      // fallback
    }
  }, []);

  if (showSuccess) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-gradient-to-br from-primary/10 via-background to-accent/5" />
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="relative z-10 text-center max-w-sm"
        >
          <div className="w-20 h-20 rounded-full bg-accent/20 flex items-center justify-center mx-auto mb-6">
            <CheckCircle className="w-10 h-10 text-accent" />
          </div>
          <h2 className="text-2xl font-bold mb-2">Activated!</h2>
          <p className="text-muted-foreground mb-2">
            Your account has been activated with the <strong className="text-accent">{planType}</strong> plan.
          </p>
          <p className="text-sm text-muted-foreground">Redirecting you to the app...</p>
          <div className="flex justify-center mt-4">
            <Loader2 className="w-5 h-5 animate-spin text-primary" />
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-gradient-to-br from-primary/10 via-background to-accent/5" />
      <div className="absolute inset-0 chalk-texture opacity-50" />

      <Card className="w-full max-w-4xl relative z-10 border-border/50 shadow-2xl">
        <CardHeader className="text-center pb-4">
          <div className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-primary/10 border border-primary/20 mx-auto mb-4">
            <GraduationCap className="w-5 h-5 text-primary" />
            <span className="text-sm font-medium text-primary">{programLabel} preparation</span>
          </div>
          <CardTitle className="text-2xl font-bold">Activate Your {programLabel} Access</CardTitle>
          <CardDescription>
            Enter an activation code issued specifically for {programLabel}. Codes for the other programme will not work here.
          </CardDescription>
        </CardHeader>

        <div className="px-4 sm:px-6">
          <SubscriptionPlans programId={programId} compact />
        </div>

        <CardContent className="space-y-6">
          <div className="bg-secondary/30 rounded-lg p-4 flex items-center gap-3">
            <Mail className="w-5 h-5 text-muted-foreground shrink-0" />
            <span className="text-sm text-muted-foreground truncate">{email}</span>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">
                Activation Code
              </label>
              <div className="relative">
                <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="XXXX-XXXX-XXXX"
                  className="pl-10 font-mono text-center tracking-[0.2em] uppercase"
                  maxLength={14}
                  disabled={validating}
                  autoFocus
                  autoComplete="off"
                />
              </div>
              {error && (
                <motion.p
                  initial={{ opacity: 0, y: -5 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="text-xs text-destructive flex items-center gap-1.5 mt-1.5"
                >
                  <AlertCircle className="w-3 h-3" />
                  {error}
                </motion.p>
              )}
              <p className="text-[10px] text-muted-foreground text-center mt-2">
                Format: XXXX-XXXX-XXXX (letters and numbers)
              </p>
            </div>

            <Button
              type="submit"
              disabled={code.trim().length < 14 || validating}
              className="w-full bg-gradient-to-r from-primary to-accent hover:opacity-90 h-12 text-base"
            >
              {validating ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Validating...
                </>
              ) : (
                <>
                  <Key className="w-4 h-4 mr-2" />
                  Activate Now
                </>
              )}
            </Button>

            <div className="flex justify-between items-center">
              <button
                type="button"
                onClick={handlePaste}
                className="text-xs text-primary hover:underline"
              >
                Paste from clipboard
              </button>
            </div>
          </form>

          <div className="pt-4 border-t border-border space-y-3">
            <div className="bg-accent/5 rounded-xl p-4 border border-accent/20">
              <p className="text-xs font-semibold text-accent mb-3 flex items-center gap-1.5">
                <DollarSign className="w-3.5 h-3.5" />
                Need an activation code?
              </p>
              <p className="text-xs text-muted-foreground mb-3">
                Contact the administrator to purchase a token:
              </p>
              <div className="space-y-2">
                <a
                  href={`mailto:${ADMIN_EMAIL}`}
                  className="flex items-center gap-2 text-xs text-primary hover:underline bg-secondary/30 rounded-lg px-3 py-2"
                >
                  <Mail className="w-3.5 h-3.5 shrink-0" />
                  {ADMIN_EMAIL}
                </a>
                <a
                  href={`https://wa.me/2348124504552?text=Hi%20I%20want%20to%20purchase%20a%20${encodeURIComponent(programLabel)}%20activation%20code`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-xs text-primary hover:underline bg-secondary/30 rounded-lg px-3 py-2"
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  08124504552 (WhatsApp)
                </a>
                <a
                  href={`https://wa.me/2347043353166?text=Hi%20I%20want%20to%20purchase%20a%20${encodeURIComponent(programLabel)}%20activation%20code`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-xs text-primary hover:underline bg-secondary/30 rounded-lg px-3 py-2"
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  07043353166 (WhatsApp)
                </a>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleSwitchProgramme()}
              disabled={switching}
              className="w-full"
            >
              {switching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Switch to {otherProgramLabel}
            </Button>
            <p className="text-center text-[11px] text-muted-foreground">
              Each programme gets its own one-day free trial the first time you enter it.
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={onSignOut}
              className="w-full text-muted-foreground"
            >
              <LogOut className="w-4 h-4 mr-2" />
              Sign out
            </Button>
          </div>

          <div className="flex flex-col items-center gap-2">
            <img src={rutexLogo} alt="Logo" className="w-8 h-8 rounded-lg object-cover" />
            <p className="text-xs text-muted-foreground">Built by <span className="font-semibold text-foreground">Rutex</span></p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default ActivationGate;
