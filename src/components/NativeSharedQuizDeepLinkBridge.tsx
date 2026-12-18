import { useEffect, useRef } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { useNavigate } from "react-router-dom";
import { NATIVE_APP_SCHEME } from "@/lib/native-app-config";
import { GROUP_INVITE_PUBLIC_HOST } from "@/lib/group-invite";
import { parseSharedQuizUrl } from "@/lib/shared-quiz-link";

function configuredSharedHosts(): Set<string> {
  const hosts = new Set([GROUP_INVITE_PUBLIC_HOST]);
  const configuredOrigin = import.meta.env.VITE_APP_URL?.trim();
  if (!configuredOrigin) return hosts;
  try {
    const url = new URL(configuredOrigin);
    if (url.protocol === "https:") hosts.add(url.hostname.toLowerCase());
  } catch {
    // Ignore a malformed public origin.
  }
  return hosts;
}

/**
 * Opens shared CBT/quiz practices inside the native app for both the HTTPS
 * App Link and the custom-scheme fallback. Preserves optional conversation
 * and group-invite context for the shared-quiz page.
 */
export function NativeSharedQuizDeepLinkBridge() {
  const navigate = useNavigate();
  // Dedupe only the double delivery (launch URL + first appUrlOpen) around
  // app start. A permanent set would swallow a legitimate second tap of the
  // same link later in the session.
  const handledRef = useRef<{ url: string; at: number } | null>(null);

  useEffect(() => {
    if (Capacitor.getPlatform() === "web") return;

    const allowedHosts = configuredSharedHosts();
    let disposed = false;

    const handleUrl = (rawUrl: string) => {
      if (disposed) return;
      const now = Date.now();
      const last = handledRef.current;
      if (last && last.url === rawUrl && now - last.at < 1500) return;
      handledRef.current = { url: rawUrl, at: now };
      const target = parseSharedQuizUrl(rawUrl, {
        allowedHosts,
        appScheme: NATIVE_APP_SCHEME,
      });
      if (!target) return;
      navigate(target.path, { replace: true });
    };

    const listener = CapacitorApp.addListener("appUrlOpen", ({ url }) => {
      handleUrl(url);
    });

    void CapacitorApp.getLaunchUrl()
      .then((launch) => {
        if (launch?.url) handleUrl(launch.url);
      })
      .catch((error) => {
        console.warn("[shared-quiz] could not read the native launch URL:", error);
      });

    return () => {
      disposed = true;
      void listener.then((handle) => handle.remove());
    };
  }, [navigate]);

  return null;
}
