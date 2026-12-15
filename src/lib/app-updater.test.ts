import { afterEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import { downloadApk, fetchLatestRelease, getReleaseApkUrl, installDownloadedApk, isNewer, parseReleaseInfo, RELEASE_APK_URL, VERSION_URL } from "./app-updater";

describe("isAndroidApp", () => {
  afterEach(() => vi.restoreAllMocks());

  it("enables the APK updater only on Android", async () => {
    const { isAndroidApp } = await import("./app-updater");
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    expect(isAndroidApp()).toBe(true);
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("ios");
    expect(isAndroidApp()).toBe(false);
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
    expect(isAndroidApp()).toBe(false);
  });
});

describe("Android-only updater operations", () => {
  afterEach(() => vi.restoreAllMocks());

  it("blocks APK download and installation on iOS before touching the native plugin", async () => {
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("ios");

    await expect(
      downloadApk(RELEASE_APK_URL, 1, "a".repeat(64), vi.fn()),
    ).rejects.toThrow("APK downloads are only available in the Android app");

    await expect(
      installDownloadedApk("/tmp/not-a-real-apk"),
    ).rejects.toThrow("APK installation is only available in the Android app");
  });

  it("blocks APK download and installation in the browser too", async () => {
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");

    await expect(
      downloadApk(RELEASE_APK_URL, 1, "a".repeat(64), vi.fn()),
    ).rejects.toThrow("APK downloads are only available in the Android app");

    await expect(
      installDownloadedApk("/tmp/not-a-real-apk"),
    ).rejects.toThrow("APK installation is only available in the Android app");
  });
});

describe("getReleaseApkUrl", () => {
  it("keeps the legacy app on its fixed APK URL", () => {
    expect(getReleaseApkUrl(41, "https://example.supabase.co/app-releases", "jupeb-master.apk"))
      .toBe("https://example.supabase.co/app-releases/jupeb-master.apk");
  });

  it("uses an immutable APK URL for each successor version", () => {
    expect(getReleaseApkUrl(200321, "https://example.supabase.co/app-releases/rutex-master-next", "rutex-master-next.apk"))
      .toBe("https://example.supabase.co/app-releases/rutex-master-next/rutex-master-next-200321.apk");
    expect(getReleaseApkUrl(200320, "https://example.supabase.co/app-releases/rutex-master-next", "rutex-master-next.apk"))
      .not.toBe(getReleaseApkUrl(200321, "https://example.supabase.co/app-releases/rutex-master-next", "rutex-master-next.apk"));
  });

  it("rejects invalid version codes", () => {
    expect(getReleaseApkUrl(0, "https://example.supabase.co/app-releases/rutex-master-next", "rutex-master-next.apk"))
      .toBe("");
  });
});


describe("fetchLatestRelease", () => {
  afterEach(() => vi.restoreAllMocks());

  it("uses a unique cache-busting query so the CDN cannot hide a newer manifest", async () => {
    const payload = {
      versionCode: 321101,
      versionName: "2.0.1211.1",
      url: getReleaseApkUrl(321101),
      sha256: "d".repeat(64),
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const release = await fetchLatestRelease();

    expect(release?.versionCode).toBe(321101);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const requestedUrl = new URL(String(fetchSpy.mock.calls[0]?.[0]));
    const manifestUrl = new URL(VERSION_URL);
    expect(requestedUrl.origin + requestedUrl.pathname).toBe(
      manifestUrl.origin + manifestUrl.pathname,
    );
    expect(requestedUrl.searchParams.get("cacheNonce")).toBeTruthy();
    expect(fetchSpy.mock.calls[0]?.[1]).toMatchObject({ cache: "no-store" });
  });

  it("changes the cache-busting value on every manifest check", async () => {
    const payload = {
      versionCode: 321101,
      url: getReleaseApkUrl(321101),
      sha256: "e".repeat(64),
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await fetchLatestRelease();
    await fetchLatestRelease();

    const first = new URL(String(fetchSpy.mock.calls[0]?.[0])).searchParams.get("cacheNonce");
    const second = new URL(String(fetchSpy.mock.calls[1]?.[0])).searchParams.get("cacheNonce");
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);
  });

  it("can validate an explicit successor release channel", async () => {
    const baseUrl = "https://example.supabase.co/app-releases/rutex-master-next";
    const apkFileName = "rutex-master-next.apk";
    const payload = {
      versionCode: 334301,
      versionName: "2.0.1343.1",
      url: getReleaseApkUrl(334301, baseUrl, apkFileName),
      sha256: "f".repeat(64),
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const release = await fetchLatestRelease({ baseUrl, apkFileName });

    expect(release).toMatchObject({
      versionCode: 334301,
      url: `${baseUrl}/rutex-master-next-334301.apk`,
    });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(
      `${baseUrl}/version.json`,
    );
  });

  it("rejects an insecure explicit release channel", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(
      fetchLatestRelease({
        baseUrl: "http://example.supabase.co/app-releases",
        apkFileName: "jupeb-master.apk",
      }),
    ).resolves.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("isNewer", () => {
  it("detects a higher published code", () => {
    expect(isNewer(2, 3)).toBe(true);
    expect(isNewer(40, 41)).toBe(true);
  });

  it("ignores equal or older codes", () => {
    expect(isNewer(3, 3)).toBe(false);
    expect(isNewer(5, 4)).toBe(false);
  });

  it("rejects non-finite codes", () => {
    expect(isNewer(NaN, 3)).toBe(false);
    expect(isNewer(2, NaN)).toBe(false);
  });
});

describe("parseReleaseInfo", () => {
  it("accepts a well-formed payload", () => {
    expect(
      parseReleaseInfo({
        versionCode: 41,
        versionName: "1.1.41",
        commit: "abc123",
        builtAt: "2026-10-16T15:00:00Z",
        url: getReleaseApkUrl(41),
        sha256: "a".repeat(64),
      }),
    ).toEqual({
      versionCode: 41,
      versionName: "1.1.41",
      commit: "abc123",
      builtAt: "2026-10-16T15:00:00Z",
      url: getReleaseApkUrl(41),
      sha256: "a".repeat(64),
      requiresReinstall: false,
    });
  });

  it("preserves the explicit one-time reinstall flag", () => {
    expect(parseReleaseInfo({
      versionCode: 42,
      url: getReleaseApkUrl(42),
      sha256: "b".repeat(64),
      requiresReinstall: true,
    })).toMatchObject({
      versionCode: 42,
      requiresReinstall: true,
    });

    // Older metadata remains valid and defaults to a normal in-place update.
    expect(parseReleaseInfo({
      versionCode: 43,
      url: getReleaseApkUrl(43),
      sha256: "c".repeat(64),
    })?.requiresReinstall).toBe(false);
  });

  it("rejects corrupt payloads", () => {
    expect(parseReleaseInfo(null)).toBeNull();
    expect(parseReleaseInfo({})).toBeNull();
    expect(parseReleaseInfo({ versionCode: "41", url: "https://x" })).toBeNull();
    expect(parseReleaseInfo({ versionCode: 41, url: "http://insecure/x.apk" })).toBeNull();
    expect(parseReleaseInfo({ versionCode: 41, url: "https://example.com/jupeb-master.apk" })).toBeNull();
    expect(parseReleaseInfo({ versionCode: 0, url: RELEASE_APK_URL, sha256: "a".repeat(64) })).toBeNull();
    expect(parseReleaseInfo({ versionCode: 41, url: getReleaseApkUrl(41), sha256: "not-a-checksum" })).toBeNull();
    // The deployed legacy root manifest must not be accepted without a SHA-256.
    expect(parseReleaseInfo({ versionCode: 44, url: getReleaseApkUrl(44) })).toBeNull();
  });
});
