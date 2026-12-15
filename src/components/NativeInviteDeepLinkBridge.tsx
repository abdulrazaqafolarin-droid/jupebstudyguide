import { useEffect } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { useNavigate } from "react-router-dom";
import { NATIVE_APP_SCHEME } from "@/lib/native-app-config";
import {
  GROUP_INVITE_PUBLIC_HOST,
  parseGroupInviteUrl,
} from "@/lib/group-invite";

function configuredInviteHosts(): Set<string> {
  const hosts = new Set([GROUP_INVITE_PUBLIC_HOST]);
  const configuredOrigin = import.meta.env.VITE_APP_URL?.trim();
  if (!configuredOrigin) return hosts;

  try {
    const url = new URL(configuredOrigin);
    if (url.protocol === "https:") hosts.add(url.hostname.toLowerCase());
  } catch {
    // A malformed public origin must never make a lookalike host trusted.
  }
  return hosts;
}

/**
 * Opens shared group invites inside the native app when Android verifies the
 * HTTPS App Link, and also understands the custom-scheme fallback used by the
 * public download page. Handles both cold launches and already-running apps.
 */
export function NativeInviteDeepLinkBridge() {
  const navigate = useNavigate();

  useEffect(() => {
    if (Capacitor.getPlatform() === "web") return;

    const allowedHosts = configuredInviteHosts();
    let disposed = false;
    const processed = new Set<string>();

    const handleUrl = (rawUrl: string) => {
      if (disposed || processed.has(rawUrl)) return;

      const target = parseGroupInviteUrl(rawUrl, {
        allowedHosts,
        appScheme: NATIVE_APP_SCHEME,
      });
      if (!target) return;

      processed.add(rawUrl);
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
        console.warn("[invite] could not read the native launch URL:", error);
      });

    return () => {
      disposed = true;
      void listener.then((handle) => handle.remove());
    };
  }, [navigate]);

  return null;
}
