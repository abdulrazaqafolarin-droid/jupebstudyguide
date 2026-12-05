import { useCallback, useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { useAuth } from "@/contexts/AuthContext";
import {
  applyNativeCaptureProtection,
  getCaptureProtectionEnabled,
} from "@/lib/captureProtection";

/**
 * Keeps the Android FLAG_SECURE state aligned with the owner-controlled
 * setting. Native code starts protected and remains protected on any
 * authentication/network failure.
 */
export function CaptureProtectionController() {
  const { user } = useAuth();

  const refresh = useCallback(async () => {
    if (!user) {
      await applyNativeCaptureProtection(true).catch(() => {});
      return;
    }

    try {
      const enabled = await getCaptureProtectionEnabled();
      await applyNativeCaptureProtection(enabled);
    } catch (error) {
      // Fail closed: an unavailable or revoked session must not leave capture open.
      console.warn("[capture-protection] Could not refresh setting; keeping protection enabled.", error);
      await applyNativeCaptureProtection(true).catch(() => {});
    }
  }, [user?.id]);

  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;

    // Re-establish the safe default before any remote setting is trusted.
    void applyNativeCaptureProtection(true).catch(() => {});
    void refresh();

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 20_000);

    const onFocus = () => { void refresh(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refresh]);

  return null;
}
