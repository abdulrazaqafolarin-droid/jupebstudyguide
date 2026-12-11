import { useEffect, useRef, useState } from "react";

/**
 * Drives the character reveal for one note. When narration reports a playback
 * progress, the reveal follows the voice but never moves backwards; otherwise
 * it runs on the grapheme-duration clock. Pausing freezes the chalk mid-word
 * and resuming continues from exactly where it stopped.
 */
export function useWritingProgress(
  active: boolean,
  durationMs: number,
  externalProgress?: number | null,
  reduceMotion = false,
  paused = false,
) {
  const [elapsed, setElapsed] = useState(0);
  const elapsedRef = useRef(0);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      elapsedRef.current = 0;
      setElapsed(0);
    }
  }, [active]);

  useEffect(() => {
    if (!active || paused) return;
    if (reduceMotion || durationMs <= 0) {
      elapsedRef.current = durationMs;
      setElapsed(durationMs);
      return;
    }
    // Only ever diff consecutive animation frames against each other: the
    // frame timestamp's clock origin is not guaranteed to match
    // performance.now(), and a mixed-origin delta would freeze the reveal.
    let last: number | null = null;
    const tick = (now: number) => {
      const delta = last === null ? 0 : Math.max(0, now - last);
      last = now;
      elapsedRef.current = Math.min(durationMs, elapsedRef.current + delta);
      setElapsed(elapsedRef.current);
      if (elapsedRef.current < durationMs) frame.current = requestAnimationFrame(tick);
      else frame.current = null;
    };
    frame.current = requestAnimationFrame(tick);
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [active, durationMs, paused, reduceMotion]);

  const external =
    typeof externalProgress === "number" && Number.isFinite(externalProgress)
      ? Math.max(0, Math.min(1, externalProgress))
      : null;
  const local = durationMs > 0 ? Math.min(1, elapsed / durationMs) : active ? 1 : 0;
  const progress = external === null ? local : Math.max(local, external);
  return { progress, finished: progress >= 0.999 };
}
