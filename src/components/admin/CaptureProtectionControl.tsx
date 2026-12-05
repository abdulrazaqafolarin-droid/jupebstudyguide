import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { isEstablishedAdminAccount } from "@/lib/adminEmail";
import {
  applyNativeCaptureProtection,
  getCaptureProtectionEnabled,
  updateCaptureProtectionEnabled,
} from "@/lib/captureProtection";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

export default function CaptureProtectionControl() {
  const { user } = useAuth();
  const isOwnerAdmin = isEstablishedAdminAccount(user?.email);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadSetting = useCallback(async () => {
    if (!isOwnerAdmin) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      setEnabled(await getCaptureProtectionEnabled());
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not load the setting.";
      setLoadError(message);
    } finally {
      setLoading(false);
    }
  }, [isOwnerAdmin]);

  useEffect(() => {
    void loadSetting();
  }, [loadSetting]);

  const handleToggle = async (nextEnabled: boolean) => {
    if (!isOwnerAdmin || saving || loading || loadError) return;

    setSaving(true);
    try {
      await updateCaptureProtectionEnabled(nextEnabled);
      setEnabled(nextEnabled);
      // Apply immediately on the admin's Android device; all other Android
      // installs fetch the same server setting on resume or within 20 seconds.
      await applyNativeCaptureProtection(nextEnabled).catch((error) => {
        console.warn("[capture-protection] Saved globally; local native refresh will retry.", error);
      });
      toast.success(
        nextEnabled
          ? "Screenshot and screen recording protection enabled"
          : "Screenshot and screen recording protection disabled",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not update capture protection.";
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  // AdminRoute already checks the configured owner email and protected profile flag.
  // Keep this additional guard so the control stays absent if rendered elsewhere.
  if (!isOwnerAdmin) return null;

  return (
    <Card className="overflow-hidden rounded-2xl border-border/70 shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <LockKeyhole className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <CardTitle className="flex items-center gap-2 text-base">
              Screenshot & screen recording protection
              <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
            </CardTitle>
            <CardDescription className="mt-1 leading-relaxed">
              Control whether the Android app blocks screenshots and screen recordings for everyone.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadError ? (
          <div className="flex flex-col gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex min-w-0 items-start gap-2 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Could not load the current setting. The existing protection remains in place. {loadError}</span>
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void loadSetting()} className="shrink-0 rounded-lg">
              Retry
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-border/70 bg-muted/30 p-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{enabled ? "Protection is ON" : "Protection is OFF"}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {enabled
                  ? "Screenshots and screen recordings are blocked."
                  : "Screenshots and screen recordings are allowed."}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {saving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              <Switch
                checked={enabled}
                onCheckedChange={(checked) => void handleToggle(checked)}
                disabled={loading || saving}
                aria-label="Enable screenshot and screen recording protection"
              />
            </div>
          </div>
        )}
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Changes apply to Android installs globally. Active apps refresh the setting within about 20 seconds or when reopened.
          The control is available only to the established owner administrator.
        </p>
        {loading && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Loading current protection setting…
          </div>
        )}
      </CardContent>
    </Card>
  );
}
