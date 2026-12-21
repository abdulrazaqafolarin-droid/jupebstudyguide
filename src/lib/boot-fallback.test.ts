// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bootSource = readFileSync(path.resolve(process.cwd(), "public", "boot.js"), "utf8");

type BootWindow = Window & { __RUTEX_BOOTED__?: boolean };

describe("boot fallback watchdog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="root"></div>';
    delete (window as BootWindow).__RUTEX_BOOTED__;
    new Function(bootSource)();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    document.body.innerHTML = "";
    delete (window as BootWindow).__RUTEX_BOOTED__;
  });

  it("keeps waiting past 10s so slow bundles can finish loading", () => {
    vi.advanceTimersByTime(10_000);
    expect(document.getElementById("rutex-boot-fallback")).toBeNull();

    vi.advanceTimersByTime(15_000);
    expect(document.getElementById("rutex-boot-fallback")).not.toBeNull();
  });

  it("never shows recovery once the app marks itself booted", () => {
    (window as BootWindow).__RUTEX_BOOTED__ = true;
    vi.advanceTimersByTime(60_000);
    expect(document.getElementById("rutex-boot-fallback")).toBeNull();
  });
});
