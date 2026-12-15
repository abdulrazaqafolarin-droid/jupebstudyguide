import { isExamProgramId, type ExamProgramId } from "@/lib/exam-program";

/** The public production origin used by shared invite links. */
export const GROUP_INVITE_PUBLIC_HOST = "rutexjupebmaster.vercel.app";

/** Current Android app scheme. Kept in sync with the release build workflow. */
export const GROUP_INVITE_APP_SCHEME = "com.rutex.jupebmaster";

/** Android App Links maps the invite path to this host in the native bridge. */
export const GROUP_INVITE_APP_HOST = "group-invite";

export const GROUP_INVITE_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;
const GROUP_INVITE_PATH_PATTERN = /^\/group-invite\/([a-f0-9]{64})\/?$/i;

export interface GroupInviteTarget {
  token: string;
  program: ExamProgramId;
  /** In-app browser path, including the programme query. */
  path: string;
  /** Custom-scheme fallback used when Android App Links are not verified yet. */
  appUrl: string;
}

export function normalizeGroupInviteToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim();
  return GROUP_INVITE_TOKEN_PATTERN.test(token) ? token.toLowerCase() : null;
}

export function normalizeGroupInviteProgram(raw: unknown): ExamProgramId {
  return isExamProgramId(raw) ? raw : "jupeb";
}

export function buildGroupInvitePath(
  token: string,
  program: ExamProgramId,
): string {
  const safeToken = normalizeGroupInviteToken(token);
  if (!safeToken) return "";
  return `/group-invite/${safeToken}?program=${normalizeGroupInviteProgram(program)}`;
}

export function buildGroupInviteDownloadPath(
  token: string,
  program: ExamProgramId,
): string {
  const safeToken = normalizeGroupInviteToken(token);
  if (!safeToken) return "/download";
  return `/download?invite=${safeToken}&program=${normalizeGroupInviteProgram(program)}`;
}

export function buildGroupInviteAppUrl(
  token: string,
  program: ExamProgramId,
  scheme = GROUP_INVITE_APP_SCHEME,
): string {
  const safeToken = normalizeGroupInviteToken(token);
  if (!safeToken || !scheme) return "";
  const cleanScheme = scheme.trim().replace(/:$/, "");
  return `${cleanScheme}://${GROUP_INVITE_APP_HOST}/${safeToken}?program=${normalizeGroupInviteProgram(program)}`;
}

/**
 * Parses both the verified HTTPS App Link and the custom-scheme fallback.
 * Unknown hosts, insecure URLs and malformed tokens are ignored.
 */
export function parseGroupInviteUrl(
  rawUrl: string,
  options: {
    allowedHosts?: Iterable<string>;
    appScheme?: string;
  } = {},
): GroupInviteTarget | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  const allowedHosts = new Set(
    [...(options.allowedHosts ?? [GROUP_INVITE_PUBLIC_HOST])]
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
  const appScheme = (options.appScheme ?? GROUP_INVITE_APP_SCHEME)
    .trim()
    .replace(/:$/, "")
    .toLowerCase();

  let token: string | null = null;

  if (
    url.protocol === "https:" &&
    allowedHosts.has(url.hostname.toLowerCase())
  ) {
    const match = url.pathname.match(GROUP_INVITE_PATH_PATTERN);
    token = normalizeGroupInviteToken(match?.[1]);
  } else if (
    url.protocol === `${appScheme}:` &&
    url.hostname.toLowerCase() === GROUP_INVITE_APP_HOST
  ) {
    token = normalizeGroupInviteToken(url.pathname.replace(/^\/+/, ""));
  }

  if (!token) return null;

  const program = normalizeGroupInviteProgram(
    url.searchParams.get("program"),
  );

  return {
    token,
    program,
    path: buildGroupInvitePath(token, program),
    appUrl: buildGroupInviteAppUrl(token, program, appScheme),
  };
}
