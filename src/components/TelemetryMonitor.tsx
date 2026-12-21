import { useEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { getInstalledVersion } from "@/lib/app-updater";
import { flush, initTelemetry, sanitizeTelemetryStack, screenName, track } from "@/lib/telemetry";

type MemoryInfo = {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
};

const MB = 1_048_576;

/**
 * Records how the app is actually used and how its lifecycle behaves on the
 * device, so scroll/lifecycle problems can be diagnosed from real data instead
 * of guessed at from CSS. Mounted once at the router root.
 *
 * Cost is intentionally tiny: the frame sampler runs a single rAF callback only
 * while the page is scrolling and emits one aggregate per burst; long tasks are
 * aggregated; memory is sampled on navigation and once a minute.
 */
export function TelemetryMonitor() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const opened = useRef(false);

  // App open: one row with device shape and the installed version.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    let cancelled = false;
    void (async () => {
      const version = await getInstalledVersion().catch(() => null);
      if (cancelled) return;
      initTelemetry(version?.versionName ?? null);
      track("app_open", { nav: "initial" }, screenName(window.location.pathname));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Navigation: which screens are visited, and how (push/pop/replace).
  useEffect(() => {
    track("screen_view", { nav: navigationType }, screenName(location.pathname));
  }, [location.pathname, navigationType]);

  // WebView visibility + unload: the clearest signal of foreground/background
  // and of sessions that are killed rather than closed.
  useEffect(() => {
    const onVisibility = () => {
      track("visibility", { state: document.visibilityState });
      if (document.visibilityState === "hidden") void flush(true);
    };
    const onPageHide = () => {
      track("page_hide", { state: document.visibilityState });
      void flush(true);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      track("page_show", { persisted: event.persisted });
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  // Native app state (background/resume) from the Android shell.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle: { remove: () => void } | undefined;
    let disposed = false;
    void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      track("app_state", { active: isActive });
      if (!isActive) void flush(true);
    })
      .then((registered) => {
        if (disposed) registered.remove();
        else handle = registered;
      })
      .catch(() => {
        // The native listener is optional.
      });
    return () => {
      disposed = true;
      handle?.remove();
    };
  }, []);

  // Frame-time sampler: one aggregate per scroll burst. This is the real
  // measurement of "hangs and skips" — long frames and p95 frame time.
  useEffect(() => {
    let raf = 0;
    let running = false;
    let last = 0;
    let start = 0;
    let frames = 0;
    let longFrames = 0;
    let sum = 0;
    let max = 0;
    const samples: number[] = [];
    let idleTimer = 0;

    const finish = () => {
      running = false;
      if (frames > 0) {
        samples.sort((a, b) => a - b);
        const p95 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))] ?? 0;
        track(
          "scroll_perf",
          {
            frames,
            longFrames,
            avg: Number((sum / frames).toFixed(1)),
            max: Number(max.toFixed(1)),
            p95: Number(p95.toFixed(1)),
            durationMs: Math.round(performance.now() - start),
          },
          screenName(window.location.pathname),
        );
      }
      frames = 0;
      longFrames = 0;
      sum = 0;
      max = 0;
      samples.length = 0;
    };

    const loop = (now: number) => {
      if (!running) return;
      if (last) {
        const dt = now - last;
        frames += 1;
        sum += dt;
        if (dt > 50) longFrames += 1;
        if (dt > max) max = dt;
        if (samples.length < 600) samples.push(dt);
      }
      last = now;
      raf = requestAnimationFrame(loop);
    };

    const onScroll = () => {
      if (!running) {
        running = true;
        last = 0;
        start = performance.now();
        raf = requestAnimationFrame(loop);
      }
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(finish, 250);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(idleTimer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // Long tasks: the main thread was blocked long enough to drop a frame.
  useEffect(() => {
    if (typeof PerformanceObserver === "undefined") return;
    let observer: PerformanceObserver | null = null;
    let count = 0;
    let total = 0;
    let max = 0;
    let timer = 0;

    const emit = () => {
      if (count > 0) {
        track(
          "long_task",
          { count, totalMs: Math.round(total), maxMs: Math.round(max) },
          screenName(window.location.pathname),
        );
      }
      count = 0;
      total = 0;
      max = 0;
    };

    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          count += 1;
          total += entry.duration;
          if (entry.duration > max) max = entry.duration;
        }
        window.clearTimeout(timer);
        timer = window.setTimeout(emit, 2_000);
      });
      observer.observe({ entryTypes: ["longtask"] });
    } catch {
      observer = null;
    }

    return () => {
      observer?.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  // Heap growth over a session is how a leak (listeners, layers) shows up.
  useEffect(() => {
    const memory = (performance as Performance & { memory?: MemoryInfo }).memory;
    if (!memory) return;
    const sample = () => {
      track("memory", {
        usedMb: Math.round(memory.usedJSHeapSize / MB),
        totalMb: Math.round(memory.totalJSHeapSize / MB),
        limitMb: Math.round(memory.jsHeapSizeLimit / MB),
      });
    };
    sample();
    const id = window.setInterval(sample, 60_000);
    return () => window.clearInterval(id);
  }, [location.pathname]);

  // Runtime errors, so a lifecycle crash is visible instead of silent.
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const error = event.error as { name?: unknown; stack?: unknown } | undefined;
      track("error", {
        message: String(event.message).slice(0, 300),
        source: String(event.filename).slice(0, 200),
        line: event.lineno,
        column: event.colno,
        name: typeof error?.name === "string" ? error.name.slice(0, 80) : undefined,
        stack: sanitizeTelemetryStack(error?.stack),
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason as { name?: unknown; message?: unknown; stack?: unknown } | undefined;
      track("unhandled_rejection", {
        message: String(reason?.message ?? event.reason).slice(0, 300),
        name: typeof reason?.name === "string" ? reason.name.slice(0, 80) : undefined,
        stack: sanitizeTelemetryStack(reason?.stack),
      });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
