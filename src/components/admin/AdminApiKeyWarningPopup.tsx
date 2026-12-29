import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, KeyRound, Waves } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { isEstablishedAdminAccount } from "@/lib/adminEmail";
import {
  computeKeyWarnings,
  type KeyWarning,
  type KeyWarningHealth,
  type KeyWarningKey,
  type KeyWarningLog,
} from "@/lib/ai-key-warnings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface AdminKey extends KeyWarningKey {
  label: string;
}

interface RawKeyHealth {
  keyId: string;
  requests: number;
  successRate: number;
  quotaErrors: number;
}

async function callAdminManager<T>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("No active admin session");

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(
      `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-key-manager`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action, ...payload }),
        signal: controller.signal,
      },
    );
    let data: Record<string, unknown>;
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      throw new Error(`Admin request failed (${response.status})`);
    }
    if (!response.ok || (typeof data.error === "string" && data.error && data.ok !== false)) {
      throw new Error(
        typeof data.error === "string" && data.error
          ? data.error
          : `Admin request failed (${response.status})`,
      );
    }
    return data as T;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function loadAdminKeyWarnings(): Promise<KeyWarning[]> {
  const keysResult = await callAdminManager<{ keys?: AdminKey[] }>("list-keys");
  if (!Array.isArray(keysResult.keys)) throw new Error("Invalid key list response");

  const [healthResult, logsResult] = await Promise.allSettled([
    callAdminManager<{ health?: RawKeyHealth[] }>("get-key-health", { days: 7 }),
    callAdminManager<{ logs?: KeyWarningLog[] }>("get-recent-logs", { limit: 50 }),
  ]);

  const health: Record<string, KeyWarningHealth> = {};
  if (healthResult.status === "fulfilled" && Array.isArray(healthResult.value.health)) {
    for (const entry of healthResult.value.health) {
      if (!entry || typeof entry.keyId !== "string") continue;
      health[entry.keyId] = {
        requests: Number(entry.requests) || 0,
        successRate: Number(entry.successRate) || 0,
        quotaErrors: Number(entry.quotaErrors) || 0,
      };
    }
  }

  const logs =
    logsResult.status === "fulfilled" && Array.isArray(logsResult.value.logs)
      ? logsResult.value.logs
      : [];

  return computeKeyWarnings(keysResult.keys, health, logs);
}

function AdminApiKeyWarningPopupInner() {
  const navigate = useNavigate();
  const [warnings, setWarnings] = useState<KeyWarning[]>([]);
  const [dismissedSignature, setDismissedSignature] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const next = await loadAdminKeyWarnings();
        if (!cancelled) setWarnings(next);
      } catch (error) {
        if (!cancelled) {
          console.warn("[admin-key-warnings] unable to load API key warnings", error);
        }
      }
    };
    void load();
    const intervalId = window.setInterval(() => void load(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, []);

  const signature = useMemo(
    () => warnings.map((warning) => `${warning.severity}:${warning.id}`).join("|"),
    [warnings],
  );

  useEffect(() => {
    if (!signature) setDismissedSignature(null);
  }, [signature]);

  const open = warnings.length > 0 && dismissedSignature !== signature;
  if (!open) return null;

  const criticalCount = warnings.filter((warning) => warning.severity === "critical").length;
  const hasFishWarning = warnings.some((warning) => warning.provider === "fish");

  const dismiss = () => setDismissedSignature(signature);
  const goTo = (section: "apikey" | "voice") => {
    dismiss();
    navigate(`/admin?section=${section}`);
  };

  return (
    <Dialog open onOpenChange={(nextOpen) => { if (!nextOpen) dismiss(); }}>
      <DialogContent
        className={cn(
          "max-h-[85vh] max-w-lg overflow-hidden border-l-4 p-0",
          criticalCount > 0
            ? "border-l-red-500 border-red-500/30"
            : "border-l-amber-500 border-amber-500/30",
        )}
      >
        <div className="flex max-h-[85vh] flex-col">
          <DialogHeader className="border-b border-border/70 px-6 pb-4 pt-6 pr-12">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
              <AlertTriangle
                className={cn(
                  "h-5 w-5 shrink-0",
                  criticalCount > 0 ? "text-red-500" : "text-amber-500",
                )}
              />
              API key warning
              <Badge
                variant={criticalCount > 0 ? "destructive" : "secondary"}
                className="text-[10px]"
              >
                {criticalCount > 0
                  ? `${criticalCount} critical`
                  : `${warnings.length} warning${warnings.length === 1 ? "" : "s"}`}
              </Badge>
            </DialogTitle>
            <DialogDescription>
              Advance key warnings — add a replacement key before students see AI requests fail.
              This pop-up is visible only to the admin.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4" role="alert" aria-live="assertive">
            <ul className="space-y-3">
              {warnings.map((warning) => (
                <li key={warning.id} className="flex items-start gap-2.5 text-sm">
                  {warning.severity === "critical" ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  )}
                  <div className="min-w-0">
                    <p
                      className={cn(
                        "font-medium",
                        warning.severity === "critical" ? "text-red-500" : "text-amber-500",
                      )}
                    >
                      {warning.title}
                    </p>
                    <p className="text-xs text-muted-foreground">{warning.message}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <DialogFooter className="gap-2 border-t border-border/70 bg-muted/30 px-6 py-4 sm:justify-end">
            <Button type="button" size="sm" variant="ghost" onClick={dismiss}>
              Dismiss
            </Button>
            {hasFishWarning && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => goTo("voice")}
                className="gap-1.5"
              >
                <Waves className="h-3.5 w-3.5" />
                Open Voice studio
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => goTo("apikey")}
              className="gap-1.5"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Open API vault
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * App-wide admin-only API key warning pop-up. Regular learners never mount
 * the data loader or see any admin key details.
 */
export function AdminApiKeyWarningPopup() {
  const { user } = useAuth();
  if (!isEstablishedAdminAccount(user?.email)) return null;
  return <AdminApiKeyWarningPopupInner />;
}

export default AdminApiKeyWarningPopup;
