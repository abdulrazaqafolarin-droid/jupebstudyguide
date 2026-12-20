/**
 * Advance-warning rules for the AI key vault.
 *
 * The goal is to warn the admin while there is still time to add a fresh key,
 * not after the pool has already run dry. The function is pure so it can be
 * unit-tested and reused by the admin UI (and any future alert dispatcher).
 */

export interface KeyWarningKey {
  id: string;
  label: string;
  provider: string;
  is_active: boolean;
  token_exhausted: boolean;
  cooldown_until: string | null;
  consecutive_failures: number;
  revive_count?: number | null;
  exhausted_cause?: string | null;
}

export interface KeyWarningHealth {
  requests: number;
  successRate: number;
  quotaErrors: number;
}

export interface KeyWarningLog {
  key_id: string;
  status: string;
  created_at: string;
}

export interface KeyWarning {
  id: string;
  severity: "critical" | "warning";
  code:
    | "no_keys"
    | "no_usable_key"
    | "single_active_key"
    | "exhausted_key"
    | "auto_revive_limit"
    | "cooling_down"
    | "failure_streak"
    | "low_success_rate"
    | "quota_error_spike";
  title: string;
  message: string;
  keyId?: string;
  provider?: string;
}

const PROVIDER_LABELS: Record<string, string> = {
  gemini: "Gemini",
  groq: "Groq",
  nvidia: "Kimi (NVIDIA)",
  fish: "Fish Audio",
};

const RECENT_QUOTA_WINDOW_MS = 15 * 60 * 1000;
const QUOTA_ERROR_SPIKE_THRESHOLD = 3;
const FAILURE_STREAK_WARNING = 3;
const LOW_SUCCESS_RATE = 0.7;
const MIN_HEALTH_REQUESTS = 5;
const AUTO_REVIVE_LIMIT = 3;

function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] || provider;
}

function cooldownActive(key: KeyWarningKey, now: number): boolean {
  if (!key.cooldown_until) return false;
  const until = Date.parse(key.cooldown_until);
  return Number.isFinite(until) && until > now;
}

export function computeKeyWarnings(
  keys: readonly KeyWarningKey[],
  health: Readonly<Record<string, KeyWarningHealth>> = {},
  logs: readonly KeyWarningLog[] = [],
  now: number = Date.now(),
): KeyWarning[] {
  const warnings: KeyWarning[] = [];
  if (keys.length === 0) {
    warnings.push({
      id: "no_keys",
      severity: "critical",
      code: "no_keys",
      title: "No AI keys configured",
      message: "Add an AI provider key now so chat, tutoring and embedding requests can run.",
    });
    return warnings;
  }

  const providers = Array.from(new Set(keys.map((key) => key.provider))).sort();
  for (const provider of providers) {
    const label = providerLabel(provider);
    const pool = keys.filter((key) => key.provider === provider);
    const usable = pool.filter((key) => key.is_active && !key.token_exhausted && !cooldownActive(key, now));
    const cooling = pool.filter((key) => key.is_active && !key.token_exhausted && cooldownActive(key, now));

    if (usable.length === 0) {
      const exhausted = pool.filter((key) => key.token_exhausted).length;
      const reason = exhausted > 0
        ? `${exhausted} of ${pool.length} ${label} key${pool.length === 1 ? "" : "s"} ${exhausted === 1 ? "is" : "are"} exhausted`
        : cooling.length > 0
          ? `all ${label} keys are cooling down`
          : `all ${label} keys are disabled`;
      warnings.push({
        id: `no_usable_key:${provider}`,
        severity: "critical",
        code: "no_usable_key",
        title: `${label} pool has no usable key`,
        message: `${reason}. Add a replacement key now to restore AI responses for this provider.`,
        provider,
      });
    } else if (usable.length === 1) {
      warnings.push({
        id: `single_active_key:${provider}`,
        severity: "warning",
        code: "single_active_key",
        title: `Only one healthy ${label} key`,
        message: `You have no failover capacity for ${label}. Add a backup key before the active key hits its quota.`,
        keyId: usable[0].id,
        provider,
      });
    }

    if (cooling.length > 0) {
      const soonest = cooling
        .map((key) => Date.parse(key.cooldown_until || ""))
        .filter(Number.isFinite)
        .sort((a, b) => a - b)[0];
      const suffix = soonest ? ` The first cooldown ends at ${new Date(soonest).toISOString().slice(11, 16)} UTC.` : "";
      warnings.push({
        id: `cooling:${provider}`,
        severity: usable.length === 0 ? "critical" : "warning",
        code: "cooling_down",
        title: `${cooling.length} ${label} key${cooling.length === 1 ? "" : "s"} cooling down`,
        message: `${cooling.length} key${cooling.length === 1 ? " is" : "s are"} temporarily paused after failures.${suffix}`,
        provider,
      });
    }
  }

  for (const key of keys) {
    const label = providerLabel(key.provider);
    if (key.token_exhausted) {
      const cause = key.exhausted_cause ? ` (${key.exhausted_cause})` : "";
      const revives = typeof key.revive_count === "number" ? key.revive_count : 0;
      const atLimit = revives >= AUTO_REVIVE_LIMIT;
      warnings.push({
        id: `exhausted:${key.id}`,
        severity: "critical",
        code: atLimit ? "auto_revive_limit" : "exhausted_key",
        title: atLimit ? `${key.label} needs manual replacement` : `${key.label} is exhausted${cause}`,
        message: atLimit
          ? `${label} auto-revival has been used ${revives}/${AUTO_REVIVE_LIMIT} times. Add a new key rather than waiting for another revival.`
          : `${label} key stopped responding${cause}. Add a replacement key proactively${revives > 0 ? ` (auto-revived ${revives}/${AUTO_REVIVE_LIMIT} times already)` : ""}.`,
        keyId: key.id,
        provider: key.provider,
      });
      continue;
    }

    if (key.is_active && key.consecutive_failures >= FAILURE_STREAK_WARNING) {
      warnings.push({
        id: `failure_streak:${key.id}`,
        severity: "warning",
        code: "failure_streak",
        title: `${key.label} is failing repeatedly`,
        message: `${label} key has ${key.consecutive_failures} consecutive failures. Add a fresh key before the pool drops to zero usable keys.`,
        keyId: key.id,
        provider: key.provider,
      });
    }

    const stats = health[key.id];
    if (stats && stats.requests >= MIN_HEALTH_REQUESTS && stats.successRate < LOW_SUCCESS_RATE) {
      warnings.push({
        id: `low_success_rate:${key.id}`,
        severity: "warning",
        code: "low_success_rate",
        title: `${key.label} success rate is low`,
        message: `${label} key succeeded on ${Math.round(stats.successRate * 100)}% of ${stats.requests} recent calls (${stats.quotaErrors} quota errors). Add a replacement before it exhausts.`,
        keyId: key.id,
        provider: key.provider,
      });
    }
  }

  const cutoff = now - RECENT_QUOTA_WINDOW_MS;
  const recentQuotaErrors = logs.filter((log) => {
    if (log.status !== "quota_error") return false;
    const at = Date.parse(log.created_at);
    return Number.isFinite(at) && at >= cutoff;
  }).length;
  if (recentQuotaErrors >= QUOTA_ERROR_SPIKE_THRESHOLD) {
    warnings.push({
      id: "quota_error_spike",
      severity: "warning",
      code: "quota_error_spike",
      title: "Quota errors are spiking",
      message: `${recentQuotaErrors} quota errors were logged in the last 15 minutes. Add fresh keys now before all providers stop responding.`,
    });
  }

  const severityRank: Record<KeyWarning["severity"], number> = { critical: 0, warning: 1 };
  return warnings.sort((a, b) =>
    severityRank[a.severity] - severityRank[b.severity] ||
    a.title.localeCompare(b.title) ||
    a.id.localeCompare(b.id)
  );
}
