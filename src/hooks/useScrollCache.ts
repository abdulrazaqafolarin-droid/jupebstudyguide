import { useEffect, type RefObject } from "react";

/**
 * Pre-promotes a heavy section to its own compositor layer shortly before it
 * scrolls into view, so the expensive first raster happens ahead of the fling
 * instead of during it. The layer is released once the section is far away,
 * which keeps GPU memory bounded and avoids the layer eviction that caused
 * blanking when every card held a permanent layer.
 *
 * Scrolling then moves a ready texture; the glass is only re-rastered when its
 * content actually changes.
 */
export function useScrollCache(
  ref: RefObject<HTMLElement | null>,
  rootMargin = "800px 0px",
) {
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      ([entry]) => node.classList.toggle("scroll-cached", entry.isIntersecting),
      { rootMargin },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      node.classList.remove("scroll-cached");
    };
  }, [ref, rootMargin]);
}
