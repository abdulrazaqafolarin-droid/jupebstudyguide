// Shared email normalization helpers. Must stay in sync with the SQL
// `public.canonical_email(text)` function in migration 20261219140100.

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isEmailLike(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 320;
}

export function emailDomain(email: string): string {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf("@");
  return at === -1 ? "" : normalized.slice(at + 1);
}

export function canonicalEmail(email: string): string {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf("@");
  if (at <= 0) return normalized;

  let local = normalized.slice(0, at);
  let domain = normalized.slice(at + 1);

  local = local.replace(/\+.*$/, "");
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.replace(/\./g, "");
    domain = "gmail.com";
  }
  if (!local) {
    local = normalized.slice(0, at);
  }
  return `${local}@${domain}`;
}
