import { useEffect, useRef, useState } from "react";

/**
 * Tracks whether the page is moving (or hidden) so expensive showcase motion
 * can yield to the scroll. `wheel` and `touchmove` arm the state before the
 * first scroll frame, so the pause lands on the gesture's first paint rather
 * than one frame after it.
 *
 * The state returns to `false` after `idleDelay` ms without movement, which is
 * when the ambient loops and autoplay resume at full quality.
 */
export function usePageActivity(idleDelay = 180) {
  const [isScrolling, setIsScrolling] = useState(false);
  const [isHidden, setIsHidden] = useState(false);
  const scrollingRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const markScrolling = () => {
      if (!scrollingRef.current) {
        scrollingRef.current = true;
        setIsScrolling(true);
      }
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        scrollingRef.current = false;
        setIsScrolling(false);
      }, idleDelay);
    };

    const syncVisibility = () => {
      setIsHidden(document.visibilityState === "hidden");
    };

    // Capture phase catches scrolling inside the app shell; the window
    // listener covers the document scroller used by the Capacitor WebView.
    document.addEventListener("scroll", markScrolling, { passive: true, capture: true });
    window.addEventListener("scroll", markScrolling, { passive: true });
    window.addEventListener("wheel", markScrolling, { passive: true });
    window.addEventListener("touchmove", markScrolling, { passive: true });
    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();

    return () => {
      document.removeEventListener("scroll", markScrolling, true);
      window.removeEventListener("scroll", markScrolling);
      window.removeEventListener("wheel", markScrolling);
      window.removeEventListener("touchmove", markScrolling);
      document.removeEventListener("visibilitychange", syncVisibility);
      window.clearTimeout(timerRef.current);
    };
  }, [idleDelay]);

  return isScrolling || isHidden;
}
