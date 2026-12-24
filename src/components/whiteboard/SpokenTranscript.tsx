import { Fragment, useEffect, useMemo, useRef } from "react";
import { narrationWordIndex, narrationWordTokens } from "@/lib/lesson-narration";
import { cn } from "@/lib/utils";

interface SpokenTranscriptProps {
  /** The exact spoken script of the turn, one paragraph per spoken beat. */
  text: string;
  /**
   * Which paragraph is the current voice beat. `null` means this message is a
   * single spoken answer and progress spans the whole text.
   */
  activeParagraph: number | null;
  /** True only while this message owns the active narration. */
  active: boolean;
  /** Audio progress 0..1 for the active beat. */
  progress: number | null;
  className?: string;
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * The tutor's spoken script, rendered word by word. The active word follows
 * the audio element's clock so a student can read along in the transcript
 * while listening to the voice. The text is plain by design: it is exactly
 * what the tutor says, not a separate summary.
 */
export function SpokenTranscript({
  text,
  activeParagraph,
  active,
  progress,
  className,
}: SpokenTranscriptProps) {
  const activeWordRef = useRef<HTMLSpanElement | null>(null);
  const paragraphs = useMemo(() => splitParagraphs(text), [text]);
  const wordsByParagraph = useMemo(
    () => paragraphs.map((paragraph) => narrationWordTokens(paragraph)),
    [paragraphs],
  );
  const paragraphOffsets = useMemo(() => {
    let cursor = 0;
    return wordsByParagraph.map((words) => {
      const start = cursor;
      cursor += words.length;
      return start;
    });
  }, [wordsByParagraph]);
  const flatWords = useMemo(
    () => (activeParagraph == null ? narrationWordTokens(paragraphs.join(" ")) : []),
    [activeParagraph, paragraphs],
  );

  let activeWord = -1;
  if (active && progress != null) {
    if (activeParagraph == null) {
      activeWord = narrationWordIndex(flatWords, progress);
    } else if (activeParagraph >= 0 && activeParagraph < wordsByParagraph.length) {
      const local = narrationWordIndex(wordsByParagraph[activeParagraph], progress);
      if (local >= 0) activeWord = paragraphOffsets[activeParagraph] + local;
    }
  }

  useEffect(() => {
    if (!active || activeWord < 0) return;
    const follow = () => {
      const node = activeWordRef.current;
      if (!node) return;
      const scroller = node.closest("[data-avatar-transcript-scroll]") as HTMLElement | null;
      if (!scroller || typeof scroller.getBoundingClientRect !== "function") return;
      const box = scroller.getBoundingClientRect();
      if (box.height <= 0) return;
      const rect = node.getBoundingClientRect();
      const margin = 12;
      if (rect.top >= box.top + margin && rect.bottom <= box.bottom - margin) return;
      if (typeof scroller.scrollTo !== "function") return;
      const top = scroller.scrollTop + (rect.top - box.top) - box.height * 0.38;
      scroller.scrollTo({
        top: Math.max(0, top),
        behavior: "auto",
      });
    };
    // Wait for the transcript's own bottom-pin effect to settle first, then
    // follow the active word so the karaoke line never starts off-screen.
    if (typeof window.requestAnimationFrame === "function") {
      const frame = window.requestAnimationFrame(follow);
      return () => window.cancelAnimationFrame(frame);
    }
    follow();
  }, [active, activeWord, text]);

  if (!paragraphs.length) return null;

  return (
    <div
      data-spoken-transcript=""
      className={cn("space-y-2 text-[13px] leading-relaxed text-foreground/90", className)}
    >
      {paragraphs.map((paragraph, paragraphIndex) => {
        const words = wordsByParagraph[paragraphIndex] ?? [];
        const base = paragraphOffsets[paragraphIndex] ?? 0;
        const paragraphTarget =
          active &&
          activeWord >= 0 &&
          (activeParagraph == null || activeParagraph === paragraphIndex);
        return (
          <p key={`${paragraphIndex}-${paragraph.slice(0, 18)}`}>
            {words.map((word, wordIndex) => {
              const globalIndex = base + wordIndex;
              const isActive = Boolean(paragraphTarget && globalIndex === activeWord);
              const isSpoken = Boolean(paragraphTarget && globalIndex < activeWord);
              return (
                <Fragment key={`${wordIndex}-${word.text}`}>
                  <span
                    ref={isActive ? activeWordRef : undefined}
                    data-narration-word=""
                    data-narration-active={isActive ? "true" : undefined}
                    className={cn(
                      "transition-none",
                      isActive
                        ? "rounded-[3px] bg-primary/25 text-foreground underline decoration-primary decoration-2 underline-offset-2"
                        : paragraphTarget
                          ? isSpoken
                            ? "text-foreground/80"
                            : "text-foreground/55"
                          : "text-foreground/90",
                    )}
                  >
                    {word.text}
                  </span>
                  {wordIndex < words.length - 1 ? " " : null}
                </Fragment>
              );
            })}
          </p>
        );
      })}
    </div>
  );
}
