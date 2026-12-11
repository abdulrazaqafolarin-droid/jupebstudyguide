import { useEffect, useRef, useState } from "react";

/**
 * Drives the character reveal for one note. When narration reports a playback
 * progress, the reveal follows the voice but never moves backwards; otherwise
 * it runs on the grapheme-duration clock.
 */
export function useWritingProgress(
  active: boolean,
  durationMs: number,
  externalProgress?: number | null,
  reduceMotion = false,
) {
  const [local, setLocal] = useState(0);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      setLocal(0);
      return;
    }
    if (reduceMotion || durationMs <= 0) {
      setLocal(1);
      return;
    }
    let start = 0;
    const tick = (time: number) => {
      if (!start) start = time;
      const progress = Math.min(1, Math.max(0, (time - start) / durationMs));
      setLocal(progress);
      if (progress < 1) frame.current = requestAnimationFrame(tick);
      else frame.current = null;
    };
    frame.current = requestAnimationFrame(tick);
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [active, durationMs, reduceMotion]);

  const external = typeof externalProgress === "number" && Number.isFinite(externalProgress)
    ? Math.max(0, Math.min(1, externalProgress))
    : null;
  const progress = external === null ? local : Math.max(local, external);
  return { progress, finished: progress >= 0.999 };
}
