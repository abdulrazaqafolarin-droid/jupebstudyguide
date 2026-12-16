import { describe, expect, it } from "vitest";
import { detectWebPlatform, isInAppBrowser, isIOSDevice } from "./browser-environment";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1";
const IPHONE_WEBVIEW =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const IPHONE_WHATSAPP =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/2.23.20.0";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const ANDROID_WEBVIEW =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36";
const IPAD_DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

describe("browser environment detection", () => {
  it("detects iPhone and iPadOS devices", () => {
    expect(isIOSDevice(IPHONE_SAFARI, "iPhone", 5)).toBe(true);
    expect(isIOSDevice(IPAD_DESKTOP_UA, "MacIntel", 5)).toBe(true);
    expect(isIOSDevice(IPAD_DESKTOP_UA, "MacIntel", 0)).toBe(false);
  });

  it("classifies phones for the download page", () => {
    expect(detectWebPlatform(IPHONE_SAFARI, "iPhone", 5)).toBe("ios");
    expect(detectWebPlatform(IPAD_DESKTOP_UA, "MacIntel", 5)).toBe("ios");
    expect(detectWebPlatform(ANDROID_CHROME, "Linux armv8l", 5)).toBe("android");
    expect(detectWebPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32", 0)).toBe(
      "desktop",
    );
  });

  it("distinguishes real iOS browsers from embedded webviews", () => {
    expect(isInAppBrowser(IPHONE_SAFARI, "iPhone", 5)).toBe(false);
    expect(isInAppBrowser(IPHONE_CHROME, "iPhone", 5)).toBe(false);
    expect(isInAppBrowser(IPHONE_WEBVIEW, "iPhone", 5)).toBe(true);
    expect(isInAppBrowser(IPHONE_WHATSAPP, "iPhone", 5)).toBe(true);
    expect(isInAppBrowser(ANDROID_WEBVIEW, "Linux armv8l", 5)).toBe(true);
    expect(isInAppBrowser(ANDROID_CHROME, "Linux armv8l", 5)).toBe(false);
  });
});
