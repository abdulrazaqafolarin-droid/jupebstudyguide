import { useEffect, useRef, useState } from "react";

/**
 * Tracks whether an element is on screen. Ambient motion and autoplay can
 * then pause while the student is reading or scrolling another section.
 *
 * Pass `enabled = false` when the caller already receives visibility from a
 * parent observer, so the same element is not observed twice.
 */
export function useOnScreen<T extends Element>(rootMargin = "150px", enabled = true) {
  const ref = useRef<T | null>(null);
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    if (!enabled) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsVisible(entry.isIntersecting),
      { rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [rootMargin, enabled]);

  return [ref, isVisible] as const;
}
