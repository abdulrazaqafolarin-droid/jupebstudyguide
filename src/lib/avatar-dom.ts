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

export interface AvatarDomTarget {
  element: HTMLElement;
  rect: RectLike;
  /** Exact visible words the tutor is pointing at, when they exist. */
  phrase: string | null;
}

const VISIBLE_TEXT_SKIP_SELECTOR =
  '[aria-hidden="true"], [data-avatar-board-label], .sr-only, .katex-mathml, script, style, noscript';

/** Read an element's rendered words without MathML duplicates or hidden UI. */
export function visibleTextOf(element: Element | null | undefined): string {
  if (!element || typeof document === "undefined") return "";
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
      if (parent.closest(VISIBLE_TEXT_SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const parts: string[] = [];
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const text = current.nodeValue?.replace(/\s+/g, " ").trim();
    if (text) parts.push(text);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function domTargetFromElement(
  element: HTMLElement,
  includePhrase = true,
): AvatarDomTarget | null {
  const rect = elementRect(element);
  if (!rect) return null;
  const phrase = includePhrase ? visibleTextOf(element) : "";
  return {
    element,
    rect,
    phrase: phrase || null,
  };
}

/**
 * The exact board word (or rendered formula) the voice is reading right now.
 * LessonBoard only marks this while the active narration beat is a board
 * phrase, so the avatar can point at the same word the student sees lit up.
 */
export function activeBoardNarrationTarget(
  root: ParentNode = document,
): AvatarDomTarget | null {
  const active = root.querySelector<HTMLElement>('[data-board-narration-active="true"]');
  return active ? domTargetFromElement(active) : null;
}

/** The exact transcript word the voice is reading during explanation beats. */
export function activeTranscriptNarrationTarget(
  root: ParentNode = document,
): AvatarDomTarget | null {
  const active = root.querySelector<HTMLElement>('[data-narration-active="true"]');
  return active ? domTargetFromElement(active) : null;
}

/**
 * Content regions inside a step, in teaching-priority order: the written body,
 * the formula, then any visual. The step's header label is deliberately not a
 * target so a cue can never prefer the chip at the top of the card over the
 * idea being explained.
 */
function boardTargetRoots(stepEl: HTMLElement): HTMLElement[] {
  const selectors = [
    "[data-avatar-board-content]",
    "[data-avatar-board-formula]",
    "[data-avatar-board-visual]",
  ];
  const regions: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const selector of selectors) {
    for (const element of Array.from(stepEl.querySelectorAll<HTMLElement>(selector))) {
      if (seen.has(element)) continue;
      seen.add(element);
      regions.push(element);
    }
  }
  return regions.length ? regions : [stepEl];
}

/**
 * Find a cue phrase only inside the active step's teaching content. A phrase
 * belonging to an earlier step must never win just because it is visible at
 * the top of the board.
 */
export function boardPhraseTarget(
  stepEl: HTMLElement,
  phrase: string,
): AvatarDomTarget | null {
  const query = phrase.replace(/\s+/g, " ").trim();
  if (!query) return null;
  for (const root of boardTargetRoots(stepEl)) {
    const rect = findPhraseRect(root, query);
    if (rect) {
      return {
        element: root,
        rect,
        phrase: query,
      };
    }
  }
  return null;
}

/**
 * A stable region to point at when the step is being explained rather than
 * read verbatim: the body first, then formula or visual. Uses the region's
 * own rect so the pointer lands in the explanation instead of the step chip.
 */
export function boardContentAnchor(stepEl: HTMLElement): AvatarDomTarget | null {
  for (const root of boardTargetRoots(stepEl)) {
    const target = domTargetFromElement(root, false);
    if (target) return target;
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

/**
 * Rectangles of the word being spoken now plus the next few words on whichever
 * surface (transcript or whiteboard) owns the voice. The avatar uses these to
 * step out of the way before a highlight lands under it.
 */
export function activeNarrationRects(root: ParentNode = document): RectLike[] {
  const output: RectLike[] = [];
  const seen = new Set<Element>();
  const add = (element: Element | null | undefined) => {
    if (!element || seen.has(element)) return;
    seen.add(element);
    const rect = elementRect(element);
    if (!rect) return;
    if (typeof window !== "undefined") {
      const width = window.innerWidth;
      const height = window.innerHeight;
      // Words scrolled off screen or clipped beyond the viewport cannot collide
      // with the avatar, so exclude them before planning a move.
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= width || rect.top >= height) {
        return;
      }
    }
    output.push(rect);
  };

  const activeTranscriptWords = Array.from(
    root.querySelectorAll<HTMLElement>('[data-narration-active="true"]'),
  );
  for (const activeWord of activeTranscriptWords) {
    const paragraph = activeWord.closest("[data-narration-paragraph]") ?? activeWord.parentElement;
    if (!paragraph) {
      add(activeWord);
      continue;
    }
    const words = Array.from(paragraph.querySelectorAll<HTMLElement>("[data-narration-word]"));
    const activeIndex = words.indexOf(activeWord);
    const start = activeIndex >= 0 ? activeIndex : 0;
    for (let offset = 0; offset < 4; offset += 1) add(words[start + offset]);
  }

  const activeBoardUnits = Array.from(
    root.querySelectorAll<HTMLElement>('[data-board-narration-active="true"]'),
  );
  for (const activeUnit of activeBoardUnits) {
    const stepRoot = activeUnit.closest("[data-board-step-state], [data-avatar-step]") ?? root;
    const byUnit = new Map<number, HTMLElement>();
    for (const element of Array.from(
      stepRoot.querySelectorAll<HTMLElement>("[data-board-narration-unit]"),
    )) {
      const raw = element.getAttribute("data-board-narration-unit");
      const unit = Number(raw);
      if (raw !== null && Number.isFinite(unit) && !byUnit.has(unit)) byUnit.set(unit, element);
    }
    const ordered = Array.from(byUnit.entries()).sort((a, b) => a[0] - b[0]);
    const activeUnitNumber = Number(activeUnit.getAttribute("data-board-narration-unit"));
    const activeIndex = ordered.findIndex(([unit]) => unit === activeUnitNumber);
    if (activeIndex < 0) {
      add(activeUnit);
      continue;
    }
    for (let offset = 0; offset < 4; offset += 1) add(ordered[activeIndex + offset]?.[1]);
  }
  return output;
}
