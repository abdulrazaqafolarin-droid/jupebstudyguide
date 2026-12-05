import { useEffect, useRef, useState } from "react";

/**
 * Tracks whether the page is actively scrolling. Glass surfaces can drop
 * their backdrop blur only while the page moves, which is the one moment the
 * re-filter cost is noticeable; the exact original glass returns at rest.
 *
 * Pass `enabled = false` when a parent already tracks scrolling.
 */
export function useIsScrolling(idleDelay = 180, enabled = true) {
  const [isScrolling, setIsScrolling] = useState(false);
  const scrollingRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      scrollingRef.current = false;
      setIsScrolling(false);
      return;
    }

    let timer: number | undefined;
    const markScrolling = () => {
      if (!scrollingRef.current) {
        scrollingRef.current = true;
        setIsScrolling(true);
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        scrollingRef.current = false;
        setIsScrolling(false);
      }, idleDelay);
    };
    // Capture phase so this also sees scrolling inside the app shell, not
    // just the window (Capacitor WebView uses both patterns). Wheel and touch
    // land before the first scroll frame, so no blurred frame slips through.
    document.addEventListener("scroll", markScrolling, { passive: true, capture: true });
    window.addEventListener("wheel", markScrolling, { passive: true });
    window.addEventListener("touchmove", markScrolling, { passive: true });
    return () => {
      document.removeEventListener("scroll", markScrolling, true);
      window.removeEventListener("wheel", markScrolling);
      window.removeEventListener("touchmove", markScrolling);
      window.clearTimeout(timer);
    };
  }, [idleDelay, enabled]);

  return isScrolling;
}
