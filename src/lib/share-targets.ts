/**
 * One-tap deep links for sending a shared-CBT link to the major chat apps.
 * Each target opens the corresponding app with the URL pre-filled (or falls
 * back to a web composer when the app is not installed).
 */

export type ShareTargetId = "whatsapp" | "telegram" | "x" | "email" | "sms";

export interface ShareTarget {
  id: ShareTargetId;
  label: string;
  href: string;
}

export interface ShareTextContext {
  /** Short sentence naming what is being shared, e.g. the CBT title. */
  title: string;
  /** Public/app link to the shared CBT. */
  url: string;
  /** Optional one-line hook shown before the link (challenge framing). */
  text?: string;
}

const enc = (value: string) => encodeURIComponent(value);

export function buildShareTargets({ title, url, text }: ShareTextContext): ShareTarget[] {
  const body = text ? `${text} ${url}` : url;
  return [
    { id: "whatsapp", label: "WhatsApp", href: `https://wa.me/?text=${enc(body)}` },
    { id: "telegram", label: "Telegram", href: `https://t.me/share/url?url=${enc(url)}&text=${enc(text ?? title)}` },
    { id: "x", label: "X", href: `https://twitter.com/intent/tweet?text=${enc(text ? `${text} ` : `${title} `)}${enc(url)}` },
    { id: "email", label: "Email", href: `mailto:?subject=${enc(title)}&body=${enc(body)}` },
    { id: "sms", label: "SMS", href: `sms:?&body=${enc(body)}` },
  ];
}
