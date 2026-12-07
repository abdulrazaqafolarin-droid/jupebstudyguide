/**
 * Turns raw errors into calm, user-facing copy.
 *
 * Notifications and toasts must never mention AI providers, keys, quotas,
 * table names, edge functions, or raw stack/HTTP details. Keep the technical
 * text in the console; show the student one clean sentence and a next step.
 */

const AUTH =
  /\b(?:401|403)\b|jwt|sign[ -]?in|logged out|unauthor|forbidden|authenticat|no longer active|session could not be verified/i;
const NETWORK =
  /network|fetch|offline|connection|timed? ?out|timeout|abort|econn|dns|socket|getaddrinfo|eai_again|enetunreach|enotfound/i;
const IMAGE = /image|vision|multimodal|\bocr\b|attachment/i;
const FILE = /file|pdf|document|parse|extract|upload/i;
const BUSY =
  /quota|rate.?limit|\b429\b|\b50[0-9]\b|overload|capacity|busy|unavailable|exhausted|cooling|high demand|provider|gemini|groq|nvidia|kimi|llama|openai/i;
const DUPLICATE = /duplicate|already exists|already taken|unique|23505/i;
const PERMISSION = /permission|denied|row-level|\brls\b|policy|not allowed|forbidden/i;

/** Internal identifiers and provider names that should never reach a student. */
const TECHNICAL =
  /gemini|groq|nvidia|kimi|llama|openai|anthropic|supabase|postgrest|pg_net|edge function|database|relation|column|schema|table|constraint|secret|api.?key|bearer|jwt|vault|quota|rate.?limit|stack|trace|exception|upstream|downstream|response body|invalid response|empty response|malformed|payload|serialization|no content|canvas|\b[45]\d\d\b/i;

function toText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw instanceof Error) return raw.message;
  if (
    raw &&
    typeof raw === 'object' &&
    'message' in raw &&
    typeof (raw as { message?: unknown }).message === 'string'
  ) {
    return (raw as { message: string }).message;
  }
  return '';
}

/**
 * Copy for AI answer streams. Provider/router details are replaced with
 * curated copy; short access and validation messages from our own backend
 * (for example "activate this programme") are kept because they tell the
 * student what to do next.
 */
export function friendlyAIError(
  raw: unknown,
  fallback = "I couldn't answer that just now. Please try again.",
): string {
  const text = toText(raw).trim();
  if (!text || text === '[object Object]') return fallback;

  if (/daily ai limit|daily limit reached/i.test(text)) {
    return "You've reached today's tutor limit. Please try again tomorrow.";
  }
  if (/(?:trial|subscription).{0,40}(?:ended|expired)|activate (?:this|your) programme/i.test(text)) {
    return 'Your access to this programme has ended. Activate it to keep using the tutor.';
  }
  if (AUTH.test(text)) return 'Please sign in again, then retry.';
  if (NETWORK.test(text)) return 'The connection dropped. Check your internet and try again.';
  if (IMAGE.test(text)) return "I couldn't read that image. Try a clearer photo or type the question.";
  if (FILE.test(text)) return "I couldn't process that file. Try a different format or type the question.";
  if (BUSY.test(text)) return 'The tutor is taking a short breather. Please try again in a moment.';
  if (TECHNICAL.test(text)) return fallback;

  const looksLikeRawData = /[{}[\]]/.test(text) || /https?:\/\//i.test(text);
  const looksLikeStack = /\b(?:Error|Exception|undefined|null)\b/i.test(text);
  return text.length <= 200 && !looksLikeRawData && !looksLikeStack ? text : fallback;
}

/**
 * Copy for ordinary UI actions (uploads, profile edits, friends, backups).
 * Short human messages from the server are kept; anything technical is
 * replaced with the caller's fallback.
 */
export function friendlyErrorMessage(raw: unknown, fallback: string): string {
  const text = toText(raw).trim();
  if (!text || text === '[object Object]') return fallback;

  if (AUTH.test(text)) return 'Your session has expired. Please sign in again.';
  if (NETWORK.test(text)) return 'The connection dropped. Check your internet and try again.';
  if (IMAGE.test(text)) return "We couldn't read that image. Try a clearer photo.";
  if (DUPLICATE.test(text)) return 'That already exists.';
  if (PERMISSION.test(text)) return "You don't have permission to do that.";
  if (FILE.test(text)) return "We couldn't process that file. Check the format and try again.";
  if (TECHNICAL.test(text)) return fallback;

  const looksLikeRawData = /[{}[\]]/.test(text) || /https?:\/\//i.test(text);
  const looksLikeStack = /\b(?:Error|Exception|undefined|null)\b/i.test(text);
  return text.length <= 140 && !looksLikeRawData && !looksLikeStack ? text : fallback;
}
