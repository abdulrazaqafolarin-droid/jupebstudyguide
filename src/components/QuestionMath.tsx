import React, { useMemo } from "react";
import "katex/dist/katex.min.css";
import { maskMath, mathPlaceholder, splitProseScripts, transformProse, type MathEntry } from "@/lib/question-math";
import { substituteMath, type KeyRef } from "@/lib/question-math-render";

/** Split bare scripts/fractions out of masked prose into new math entries. */
function remaskScripts(masked: string, maths: MathEntry[]): string {
  let out = "";
  for (const seg of splitProseScripts(masked)) {
    if (seg.isMath) {
      out += mathPlaceholder(maths.length);
      maths.push({ latex: seg.text, isBlock: false });
    } else {
      out += seg.text;
    }
  }
  return out;
}

type ImageEntry = { alt: string; url: string };

function renderLines(text: string, keyRef: KeyRef, images: ImageEntry[]): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  text.split("\n").forEach((line, i) => {
    if (i > 0) parts.push(<br key={`br-${keyRef.key++}`} />);
    const bullet = line.match(/^\s*([-•*]|\d+\.)\s+(.*)$/);
    if (bullet) {
      parts.push(
        <span key={keyRef.key++} className="flex items-start gap-2">
          <span className="text-primary shrink-0">{bullet[1]}</span>
          <span>{renderInlineText(bullet[2], keyRef.key, images)}</span>
        </span>
      );
      keyRef.key += 10;
      return;
    }
    parts.push(...renderInlineText(line, keyRef.key, images));
    keyRef.key += 10;
  });
  return parts;
}

interface QuestionMathProps {
  content: string;
  className?: string;
  /** Render spans only (safe inside <button>/<p> — avoids div-in-button nesting). */
  inline?: boolean;
}

/**
 * Renders question-bank content (stems, options, explanations).
 *
 * DB content mixes styles: `$...$` LaTeX (often with over-escaped `\\`),
 * bare `x^2` / `CO_2` scripts, `n/m` fractions, `\ce{...}` chemistry
 * (mhchem is NOT available in KaTeX), and plain prose.
 *
 * Pipeline (order matters):
 *   1. Split out existing `$...$` / `$$...$$` spans FIRST so later
 *      transforms can never corrupt valid LaTeX.
 *   2. Normalize math spans: collapse `\\` runs, `\ce` -> `\mathrm`
 *      with subscripted digits, ASCII `->` -> `\rightarrow`.
 *   3. Split bare `^`/`_` scripts and `n/m` fractions out of text spans
 *      into their own math nodes.
 *   4. Render math via KaTeX with a per-node plain-text fallback
 *      (a failing node can never blank the question).
 *   5. Render text with light inline formatting (bold/italic/code).
 */
function renderInlineText(rawText: string, startKey: number, images: ImageEntry[]): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  // Explanation diagrams are stored as Markdown images behind a marker so the
  // renderer can show them without exposing them in the question stem.
  const text = rawText.replace(/\[\[answer-image\]\]/g, "").trimEnd();
  let key = startKey;
  const re = /\uE000IMG(\d+)\uE000|!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)|(\*\*|__)(.*?)\4|(\*|_)([^*_]+?)\6|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const image = images[Number(m[1])];
      if (image) {
        parts.push(
          <img
            key={key++}
            src={image.url}
            alt={image.alt || "Explanation diagram"}
            loading="lazy"
            className="my-2 max-h-64 w-auto rounded-lg border border-border bg-background object-contain"
          />
        );
      }
    } else if (m[3]) {
      parts.push(
        <img
          key={key++}
          src={m[3]}
          alt={m[2] || "Explanation diagram"}
          loading="lazy"
          className="my-2 max-h-64 w-auto rounded-lg border border-border bg-background object-contain"
        />
      );
    } else if (m[4]) parts.push(<strong key={key++} className="font-semibold text-foreground">{m[5]}</strong>);
    else if (m[6]) parts.push(<em key={key++} className="italic">{m[7]}</em>);
    else if (m[8]) {
      parts.push(
        <code key={key++} className="bg-secondary/70 text-primary px-1.5 py-0.5 rounded font-mono text-sm">
          {m[8]}
        </code>
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length > 0 ? parts : [text];
}

export const QuestionMath: React.FC<QuestionMathProps> = ({ content, className = "", inline = false }) => {
  const nodes = useMemo(() => {
    if (!content) return null;
    // Mask Markdown images first so URL underscores are never rewritten by the
    // prose/math transforms.
    const images: ImageEntry[] = [];
    const protectedContent = content.replace(
      /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g,
      (_match, alt: string, url: string) => {
        images.push({ alt, url });
        return `\uE000IMG${images.length - 1}\uE000`;
      },
    );
    // Mask math spans first so prose transforms can never corrupt LaTeX,
    // and bold/italic can span across math.
    const { masked, maths } = maskMath(protectedContent);
    // Lone $ (all paired spans are masked) + prose transforms.
    const cleaned = transformProse(masked.replace(/\$/g, ""));
    // Split bare scripts/fractions into additional math nodes.
    const remasked = remaskScripts(cleaned, maths);
    const keyRef: KeyRef = { key: 0 };
    const parts: React.ReactNode[] = [];
    for (const n of renderLines(remasked, keyRef, images)) substituteMath(n, maths, keyRef, parts);
    return parts.length > 0 ? parts : content;
  }, [content]);

  if (inline) {
    return <span className={`question-content ${className}`.trim()} onCopy={(event) => event.preventDefault()}
      onCut={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}>{nodes}</span>;
  }
  return (
    <div className={`question-content max-w-full min-w-0 break-words [overflow-wrap:anywhere] ${className}`} onCopy={(event) => event.preventDefault()}
      onCut={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}>
      {nodes}
    </div>
  );
};

export default QuestionMath;
