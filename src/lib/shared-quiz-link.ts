import { GROUP_INVITE_APP_SCHEME, GROUP_INVITE_PUBLIC_HOST, normalizeGroupInviteToken } from "@/lib/group-invite";
import {
  buildSharedQuizPath,
  normalizeSharedQuizToken,
  SHARED_QUIZ_PUBLIC_PATH,
} from "@/lib/shared-quiz";

export const SHARED_QUIZ_APP_HOST = "shared-quiz";
export const SHARED_QUIZ_APP_SCHEME = GROUP_INVITE_APP_SCHEME;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SharedQuizDeepLink {
  token: string;
  path: string;
  conversationId: string | null;
  groupInviteToken: string | null;
}

function normalizeConversationId(raw: string | null): string | null {
  const value = raw?.trim() ?? "";
  return UUID_PATTERN.test(value) ? value.toLowerCase() : null;
}

function buildPath(
  token: string,
  conversationId: string | null,
  groupInviteToken: string | null,
): string {
  const params = new URLSearchParams();
  if (conversationId) params.set("conversation", conversationId);
  if (groupInviteToken) params.set("group_invite", groupInviteToken);
  const base = buildSharedQuizPath(token);
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

/**
 * Parses verified HTTPS App Links and the custom-scheme fallback used for
 * shared CBT/quiz practices. Unknown hosts, insecure URLs and malformed
 * tokens are ignored so a lookalike link can never navigate the app.
 */
export function parseSharedQuizUrl(
  rawUrl: string,
  options: {
    allowedHosts?: Iterable<string>;
    appScheme?: string;
  } = {},
): SharedQuizDeepLink | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  const allowedHosts = new Set(
    [...(options.allowedHosts ?? [GROUP_INVITE_PUBLIC_HOST])].map((host) => host.toLowerCase()),
  );
  const appScheme = (options.appScheme ?? SHARED_QUIZ_APP_SCHEME).replace(/:$/, "").toLowerCase();
  let token: string | null = null;

  if (url.protocol === "https:") {
    if (!allowedHosts.has(url.hostname.toLowerCase())) return null;
    const prefix = `${SHARED_QUIZ_PUBLIC_PATH}/`;
    if (!url.pathname.startsWith(prefix)) return null;
    token = normalizeSharedQuizToken(url.pathname.slice(prefix.length).replace(/\/$/, ""));
  } else if (url.protocol === `${appScheme}:`) {
    // Capacitor custom scheme: com.rutex.jupebmaster://shared-quiz/<token>
    if (url.hostname.toLowerCase() !== SHARED_QUIZ_APP_HOST) return null;
    token = normalizeSharedQuizToken(url.pathname.replace(/^\//, "").replace(/\/$/, ""));
  } else {
    return null;
  }

  if (!token) return null;

  const conversationId = normalizeConversationId(url.searchParams.get("conversation"));
  const groupInviteToken = normalizeGroupInviteToken(url.searchParams.get("group_invite"));

  return {
    token,
    path: buildPath(token, conversationId, groupInviteToken),
    conversationId,
    groupInviteToken,
  };
}
