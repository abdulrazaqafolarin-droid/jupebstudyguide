import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

/**
 * Reveals streamed text progressively so answers visibly type themselves even
 * when the provider delivers a large first chunk (or the non-streaming
 * fallback returns the whole answer at once).
 *
 * LaTeX handling: if the requested slice would end inside an unclosed `$…$`
 * span but the full target already contains the closing delimiter, jump to the
 * end of that span so KaTeX only receives complete expressions. While the
 * closing delimiter has not arrived yet, reveal raw text — never stall, and
 * never move backwards.
 */
export function safeRevealLength(text: string, visible: number): number {
  const limit = Math.max(0, Math.min(visible, text.length));
  let dollars = 0;
  for (let index = 0; index < limit; index += 1) {
    if (text[index] !== '$') continue;
    if (isEscaped(text, index)) continue;
    dollars += 1;
  }
  if (dollars % 2 === 0) return limit;

  // The slice ends inside math. If the target already holds the closing
  // delimiter, finish the whole span atomically.
  for (let index = limit; index < text.length; index += 1) {
    if (text[index] !== '$' || isEscaped(text, index)) continue;
    let end = index + 1;
    while (end < text.length && text[end] === '$') end += 1;
    return end;
  }

  // Still streaming the expression: show the raw characters rather than
  // freezing at the opening delimiter. It renders once the close arrives.
  return limit;
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let previous = index - 1; previous >= 0 && text[previous] === '\\'; previous -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

const MAX_CHARS_PER_FRAME = 28;
const CATCH_UP_RATIO = 0.22;
/** Cap reveal work at ~35fps — re-parsing KaTeX at 60fps janks low-end phones. */
const TYPEWRITER_FRAME_MS = 28;

export interface TypewriterState {
  text: string;
  isTyping: boolean;
}

export function useTypewriter(content: string, enabled: boolean): TypewriterState {
  const reduceMotion = useReducedMotion();
  const initialVisible = enabled && !reduceMotion ? 0 : content.length;
  const [visible, setVisible] = useState(initialVisible);
  const visibleRef = useRef(initialVisible);
  const contentRef = useRef(content);
  const wasAnimatedRef = useRef(enabled && !reduceMotion);
  contentRef.current = content;
  if (enabled) wasAnimatedRef.current = true;

  useEffect(() => {
    if (reduceMotion) {
      visibleRef.current = contentRef.current.length;
      setVisible(contentRef.current.length);
      return;
    }
    if (!enabled && !wasAnimatedRef.current) {
      visibleRef.current = contentRef.current.length;
      setVisible(contentRef.current.length);
      return;
    }

    let frame = 0;
    let lastTick = 0;
    const step = (now: number) => {
      if (now - lastTick < TYPEWRITER_FRAME_MS) {
        frame = requestAnimationFrame(step);
        return;
      }
      lastTick = now;
      const target = contentRef.current;
      const goal = target.length;
      const previous = visibleRef.current;
      // Reaching the current target stops the loop. If more text streams in,
      // `content.length` changes and this effect starts a fresh loop.
      if (previous >= goal) return;
      const gap = goal - previous;
      const advance = Math.max(1, Math.min(MAX_CHARS_PER_FRAME, Math.ceil(gap * CATCH_UP_RATIO)));
      const next = safeRevealLength(target, previous + advance);
      visibleRef.current = next;
      setVisible(next);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [content.length, enabled, reduceMotion]);

  const clamped = Math.min(visible, content.length);
  return {
    text: reduceMotion ? content : content.slice(0, clamped),
    isTyping: !reduceMotion && clamped < content.length,
  };
}
