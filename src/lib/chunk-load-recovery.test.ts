import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reload = vi.fn();
const replace = vi.fn();
let originalLocation: Location;

describe("chunk-load recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    sessionStorage.clear();
    reload.mockReset();
    replace.mockReset();
    originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        href: "https://rutexjupebmaster.vercel.app/jamb/chat/abc?conversation=1#hash",
        reload,
        replace,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("recognises stale chunk failures across Chrome, Safari and Firefox", async () => {
    const { isChunkLoadError } = await import("./chunk-load-recovery");
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module: https://x/a.js"))).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("error loading dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/x.css"))).toBe(true);
    expect(isChunkLoadError(new Error("Ordinary render failure"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it("adds swreset without losing the current route, query or hash", async () => {
    const { buildCacheResetUrl } = await import("./chunk-load-recovery");
    expect(
      buildCacheResetUrl("https://rutexjupebmaster.vercel.app/shared-activity/abc?conversation=1#top"),
    ).toBe("https://rutexjupebmaster.vercel.app/shared-activity/abc?conversation=1&swreset=1#top");
  });

  it("reloads twice, then resets the service worker once, then stops", async () => {
    let recovery = await import("./chunk-load-recovery");
    expect(recovery.recoverFromChunkLoadError()).toBe("reload");
    vi.advanceTimersByTime(60);
    expect(reload).toHaveBeenCalledTimes(1);

    vi.resetModules();
    recovery = await import("./chunk-load-recovery");
    expect(recovery.recoverFromChunkLoadError()).toBe("reload");
    vi.advanceTimersByTime(60);
    expect(reload).toHaveBeenCalledTimes(2);

    vi.resetModules();
    recovery = await import("./chunk-load-recovery");
    expect(recovery.recoverFromChunkLoadError()).toBe("reset");
    vi.advanceTimersByTime(60);
    expect(replace).toHaveBeenCalledWith(
      "https://rutexjupebmaster.vercel.app/jamb/chat/abc?conversation=1&swreset=1#hash",
    );

    vi.resetModules();
    recovery = await import("./chunk-load-recovery");
    expect(recovery.recoverFromChunkLoadError()).toBe("none");
  });

  it("prevents duplicate preload errors from scheduling multiple reloads", async () => {
    const { installChunkLoadRecovery } = await import("./chunk-load-recovery");
    const cleanup = installChunkLoadRecovery();
    const event = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(event);
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    vi.advanceTimersByTime(60);
    expect(event.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();
  });
});
