export type WebPlatform = "android" | "ios" | "desktop";

/**
 * iOS 13+ reports itself as `MacIntel` on iPad, so user-agent sniffing alone
 * is not enough. Touch support distinguishes an iPad from a real Mac.
 */
export function isIOSDevice(
  userAgent = navigator.userAgent,
  platform = navigator.platform,
  maxTouchPoints = navigator.maxTouchPoints,
): boolean {
  if (/iPad|iPhone|iPod/i.test(userAgent)) return true;
  return platform === "MacIntel" && maxTouchPoints > 1;
}

export function detectWebPlatform(
  userAgent = navigator.userAgent,
  platform = navigator.platform,
  maxTouchPoints = navigator.maxTouchPoints,
): WebPlatform {
  if (isIOSDevice(userAgent, platform, maxTouchPoints)) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  return "desktop";
}

const IOS_IN_APP_BROWSER_TOKEN =
  /(FBAN|FBAV|FB_IAB|Instagram|Line\/|Twitter|MicroMessenger|WhatsApp|Snapchat|Pinterest|LinkedInApp|GSA\/)/i;

const IOS_REAL_BROWSER_TOKEN =
  /(CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Brave)/i;

/**
 * Returns true for embedded webviews such as WhatsApp, Instagram, Facebook
 * and Gmail. Google blocks OAuth inside these webviews, and iOS does not
 * offer "Add to Home Screen" there, so the join flow must send users to
 * Safari first.
 */
export function isInAppBrowser(
  userAgent = navigator.userAgent,
  platform = navigator.platform,
  maxTouchPoints = navigator.maxTouchPoints,
): boolean {
  if (IOS_IN_APP_BROWSER_TOKEN.test(userAgent)) return true;

  if (/Android/i.test(userAgent)) {
    // Android WebView user agents contain `; wv`; Chrome Custom Tabs do not.
    return /;\s*wv\b/i.test(userAgent);
  }

  if (!isIOSDevice(userAgent, platform, maxTouchPoints)) return false;
  if (IOS_REAL_BROWSER_TOKEN.test(userAgent)) return false;

  // WKWebView user agents omit Safari's `Version/...` token, while Safari
  // itself includes both `Version/...` and `Safari/...`.
  return !/Version\/[\d.]+/i.test(userAgent) || !/Safari\//i.test(userAgent);
}
