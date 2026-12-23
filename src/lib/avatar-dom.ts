import { rectLike, type RectLike } from "./avatar-director";

const PHRASE_SKIP_SELECTOR =
  '[aria-hidden="true"], .sr-only, .katex-mathml, script, style, noscript';

/** Convert an element's client rect into a plain, test-friendly rect. */
export function elementRect(element: Element | null | undefined): RectLike | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  return rectLike(rect);
}

/**
 * Find the exact on-screen rectangle of a phrase inside a DOM subtree. This is
 * what lets the tutor point at the words it is saying rather than vaguely at
 * the whole card. It walks text nodes so phrases can cross bold/italic spans,
 * and skips duplicate MathML / screen-reader copies.
 */
export function findPhraseRect(root: Element, phrase: string): RectLike | null {
  const query = phrase.replace(/\s+/g, " ").trim().toLowerCase();
  if (query.length < 2 || typeof document === "undefined") return null;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      if (parent.closest(PHRASE_SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const chars: string[] = [];
  const map: Array<{ node: Text; offset: number }> = [];
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const textNode = current as Text;
    const text = textNode.nodeValue ?? "";
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (/\s/.test(char)) {
        if (chars.length > 0 && chars[chars.length - 1] !== " ") {
          chars.push(" ");
          map.push({ node: textNode, offset: index });
        }
      } else {
        chars.push(char.toLowerCase());
        map.push({ node: textNode, offset: index });
      }
    }
    if (chars.length > 0 && chars[chars.length - 1] !== " ") {
      chars.push(" ");
      map.push({ node: textNode, offset: Math.max(0, text.length - 1) });
    }
  }

  const haystack = chars.join("");
  let from = 0;
  while (from <= haystack.length - query.length) {
    const index = haystack.indexOf(query, from);
    if (index === -1) return null;
    const start = map[index];
    const end = map[index + query.length - 1];
    if (start && end) {
      try {
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, Math.min(end.node.nodeValue?.length ?? end.offset + 1, end.offset + 1));
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return rectLike(rect);
      } catch {
        // A detached node can invalidate the range; keep looking.
      }
    }
    from = index + 1;
  }
  return null;
}

/** Pick the phrase rect if found, otherwise the element's own rect. */
export function targetRectForPhrase(
  element: Element | null | undefined,
  phrase?: string | null,
): { rect: RectLike | null; matchedPhrase: string | null } {
  if (!element) return { rect: null, matchedPhrase: null };
  if (phrase) {
    const phraseRect = findPhraseRect(element, phrase);
    if (phraseRect) return { rect: phraseRect, matchedPhrase: phrase.trim() };
  }
  return { rect: elementRect(element), matchedPhrase: null };
}

/** Elements currently intersecting a scroll viewport. */
export function visibleElementsWithin(container: Element | null, selector: string): HTMLElement[] {
  if (!container) return [];
  const viewport = elementRect(container);
  if (!viewport) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter((element) => {
    const rect = elementRect(element);
    if (!rect) return false;
    return rect.bottom > viewport.top + 4 && rect.top < viewport.bottom - 4;
  });
}
