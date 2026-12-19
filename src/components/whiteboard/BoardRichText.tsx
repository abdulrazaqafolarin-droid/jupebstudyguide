import { useMemo } from "react";
import type { ReactNode } from "react";
import katex from "katex";
import { cn } from "@/lib/utils";
import {
  parseBoardMarkdown,
  type BoardBlock,
  type BoardInline,
} from "@/lib/board-markdown";
import { splitGraphemes } from "@/lib/board-writing";
import { BOARD_HEADING_COLORS, type BoardHeadingColor } from "@/lib/whiteboard-tutor";

interface BoardRichTextProps {
  content: string;
  className?: string;
  /** Grapheme budget; omit for the finished text. */
  reveal?: number;
  /** Show a caret at the writing edge. */
  typing?: boolean;
  compact?: boolean;
  /** Explicit heading colour for a whole note. */
  headingColor?: BoardHeadingColor | null;
}

function colorForHeading(text: string, explicit?: BoardHeadingColor | null): string | null {
  if (explicit) return BOARD_HEADING_COLORS[explicit];
  const lower = text.toLowerCase();
  if (/\b(recap|summary|takeaway|remember|key idea)\b/.test(lower)) return BOARD_HEADING_COLORS.blue;
  if (/\b(mistake|trap|warning|watch out|wrong|avoid)\b/.test(lower)) return BOARD_HEADING_COLORS.coral;
  if (/\b(tip|shortcut|exam hack|quick)\b/.test(lower)) return BOARD_HEADING_COLORS.peach;
  if (/\b(question|check|try|your turn)\b/.test(lower)) return BOARD_HEADING_COLORS.lavender;
  if (/\b(answer|result|conclusion|final)\b/.test(lower)) return BOARD_HEADING_COLORS.mint;
  return null;
}

function inlineChars(token: BoardInline): number {
  switch (token.type) {
    case "text":
      return splitGraphemes(token.text).length;
    case "code":
      return splitGraphemes(token.text).length;
    case "math":
      return splitGraphemes(token.latex).length;
    case "break":
      return 1;
    default:
      return token.children.reduce((total, child) => total + inlineChars(child), 0);
  }
}

function tokensChars(tokens: BoardInline[]): number {
  return tokens.reduce((total, token) => total + inlineChars(token), 0);
}

function blockChars(block: BoardBlock): number {
  switch (block.type) {
    case "heading":
    case "paragraph":
    case "quote":
      return tokensChars(block.children);
    case "list":
      return block.items.reduce((total, item) => total + tokensChars(item), 0);
    case "code":
      return splitGraphemes(block.code).length;
    case "math":
      return splitGraphemes(block.latex).length;
    case "table":
      return [...block.headers, ...block.rows.flat()].reduce(
        (total, cell) => total + tokensChars(cell),
        0,
      );
    default:
      return 0;
  }
}

function renderInline(
  tokens: BoardInline[],
  budget: { remaining: number },
  keyPrefix: string,
): ReactNode[] {
  const output: ReactNode[] = [];
  tokens.forEach((token, index) => {
    const key = `${keyPrefix}-${index}`;
    if (budget.remaining <= 0) return;

    switch (token.type) {
      case "text": {
        const graphemes = splitGraphemes(token.text);
        const take = Math.max(0, Math.min(graphemes.length, budget.remaining));
        const visible = graphemes.slice(0, take).join("");
        budget.remaining -= take;
        if (visible) output.push(<span key={key}>{visible}</span>);
        break;
      }
      case "break":
        budget.remaining -= 1;
        output.push(<br key={key} />);
        break;
      case "code": {
        const graphemes = splitGraphemes(token.text);
        const visible = graphemes.slice(0, budget.remaining).join("");
        budget.remaining -= graphemes.length;
        output.push(
          <code
            key={key}
            className="rounded bg-secondary/70 px-1 py-0.5 font-mono text-[0.86em] text-primary"
          >
            {visible}
          </code>,
        );
        break;
      }
      case "math": {
        const graphemes = splitGraphemes(token.latex);
        if (budget.remaining >= graphemes.length) {
          budget.remaining -= graphemes.length;
          output.push(
            <span
              key={key}
              className="inline-block max-w-full overflow-x-auto align-middle"
              dangerouslySetInnerHTML={{
                __html: katex.renderToString(token.latex, {
                  throwOnError: false,
                  displayMode: false,
                  strict: "ignore",
                  trust: false,
                }),
              }}
            />,
          );
        } else {
          const visible = graphemes.slice(0, budget.remaining).join("");
          budget.remaining = 0;
          output.push(
            <code key={key} className="font-mono text-[0.86em] text-muted-foreground">
              {visible}
            </code>,
          );
        }
        break;
      }
      default: {
        const children = renderInline(token.children, budget, key);
        switch (token.type) {
          case "strong":
            output.push(
              <strong key={key} className="font-semibold text-foreground">
                {children}
              </strong>,
            );
            break;
          case "em":
            output.push(<em key={key}>{children}</em>);
            break;
          case "strike":
            output.push(<s key={key}>{children}</s>);
            break;
          case "underline":
            output.push(
              <u key={key} className="decoration-primary/70 decoration-2 underline-offset-2">
                {children}
              </u>,
            );
            break;
          case "mark":
            output.push(
              <mark
                key={key}
                className="rounded-[3px] px-0.5 text-foreground"
                style={{ backgroundColor: token.color ? `${token.color}55` : "hsl(var(--primary) / 0.22)" }}
              >
                {children}
              </mark>,
            );
            break;
          case "color":
            output.push(
              <span key={key} style={{ color: token.color }}>
                {children}
              </span>,
            );
            break;
          case "circle":
            output.push(
              <span
                key={key}
                className="mx-0.5 inline-block rounded-full border-[1.5px] border-current px-1.5 py-[1px] leading-tight"
                style={token.color ? { color: token.color } : undefined}
              >
                {children}
              </span>,
            );
            break;
          case "box":
            output.push(
              <span
                key={key}
                className="mx-0.5 inline-block rounded-md border-[1.5px] border-current px-1.5 py-[1px] leading-tight"
                style={token.color ? { color: token.color } : undefined}
              >
                {children}
              </span>,
            );
            break;
          case "check":
            output.push(
              <span key={key} className="inline-flex items-baseline gap-1 text-[hsl(var(--accent))]">
                <span aria-hidden="true">✓</span>
                <span className="text-foreground">{children}</span>
              </span>,
            );
            break;
          case "cross":
            output.push(
              <span key={key} className="inline-flex items-baseline gap-1 text-destructive">
                <span aria-hidden="true">✕</span>
                <span className="text-foreground line-through decoration-destructive/60">{children}</span>
              </span>,
            );
            break;
          case "sub":
            output.push(<sub key={key}>{children}</sub>);
            break;
          case "sup":
            output.push(<sup key={key}>{children}</sup>);
            break;
          case "link":
            output.push(
              <a
                key={key}
                href={token.href}
                target="_blank"
                rel="noreferrer noopener"
                className="font-medium text-primary underline decoration-primary/40 underline-offset-2"
              >
                {children}
              </a>,
            );
            break;
          default:
            output.push(<span key={key}>{children}</span>);
        }
      }
    }
  });
  return output;
}

function renderHeading(
  block: Extract<BoardBlock, { type: "heading" }>,
  budget: { remaining: number },
  key: string,
  headingColor?: BoardHeadingColor | null,
) {
  const text = block.children.map((token) => ("text" in token ? token.text : "")).join("");
  const color = colorForHeading(text, headingColor);
  const size =
    block.level === 1
      ? "text-[17px]"
      : block.level === 2
        ? "text-[15px]"
        : block.level === 3
          ? "text-[13.5px]"
          : "text-[12.5px]";
  return (
    <p
      key={key}
      className={cn("mt-1 font-bold leading-tight tracking-[-0.01em]", size)}
      style={color ? { color } : undefined}
    >
      {renderInline(block.children, budget, key)}
    </p>
  );
}

export function BoardRichText({
  content,
  className,
  reveal,
  typing = false,
  compact = false,
  headingColor,
}: BoardRichTextProps) {
  const blocks = useMemo(() => parseBoardMarkdown(content), [content]);
  const budget = { remaining: typeof reveal === "number" ? Math.max(0, reveal) : Number.MAX_SAFE_INTEGER };
  const total = useMemo(() => blocks.reduce((sum, block) => sum + blockChars(block), 0), [blocks]);
  const finished = typeof reveal !== "number" || reveal >= total;

  const nodes: ReactNode[] = [];
  blocks.forEach((block, index) => {
    const key = `block-${index}`;
    if (budget.remaining <= 0 && block.type !== "divider") return;

    switch (block.type) {
      case "heading":
        nodes.push(renderHeading(block, budget, key, headingColor));
        break;
      case "paragraph":
        nodes.push(
          <p key={key} className={cn("mt-0.5", compact ? "text-[11.5px]" : "text-[12.5px]")}>
            {renderInline(block.children, budget, key)}
          </p>,
        );
        break;
      case "quote":
        nodes.push(
          <blockquote
            key={key}
            className="mt-1 border-l-2 border-primary/45 pl-2 text-muted-foreground"
          >
            {renderInline(block.children, budget, key)}
          </blockquote>,
        );
        break;
      case "list": {
        const items = block.items.map((item, itemIndex) => (
          <li key={`${key}-item-${itemIndex}`} className="flex items-start gap-1.5">
            <span className="mt-[0.15em] shrink-0 text-primary/80" aria-hidden="true">
              {block.ordered ? `${itemIndex + 1}.` : "•"}
            </span>
            <span className="min-w-0 flex-1">{renderInline(item, budget, `${key}-i${itemIndex}`)}</span>
          </li>
        ));
        nodes.push(
          block.ordered ? (
            <ol key={key} className="mt-1 space-y-0.5 pl-0.5">
              {items}
            </ol>
          ) : (
            <ul key={key} className="mt-1 space-y-0.5 pl-0.5">
              {items}
            </ul>
          ),
        );
        break;
      }
      case "code":
        nodes.push(
          <pre
            key={key}
            className="mt-1 overflow-x-auto rounded-lg border border-border/60 bg-secondary/55 px-2 py-1.5 font-mono text-[10.5px] leading-relaxed"
          >
            <code>{block.code.slice(0, Math.max(0, budget.remaining))}</code>
          </pre>,
        );
        budget.remaining -= block.code.length;
        break;
      case "math":
        if (budget.remaining >= block.latex.length || finished) {
          nodes.push(
            <div key={key} className="mt-1 overflow-x-auto text-center">
              <span
                dangerouslySetInnerHTML={{
                  __html: katex.renderToString(block.latex, {
                    throwOnError: false,
                    displayMode: true,
                    strict: "ignore",
                    trust: false,
                  }),
                }}
              />
            </div>,
          );
          budget.remaining -= block.latex.length;
        } else {
          budget.remaining = 0;
        }
        break;
      case "table":
        nodes.push(
          <div key={key} className="mt-1.5 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead>
                <tr>
                  {block.headers.map((header, headerIndex) => (
                    <th
                      key={`${key}-h-${headerIndex}`}
                      className="border-b border-border/70 px-1.5 py-1 font-semibold text-muted-foreground"
                    >
                      {renderInline(header, budget, `${key}-h${headerIndex}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={`${key}-r-${rowIndex}`}>
                    {row.map((cell, cellIndex) => (
                      <td
                        key={`${key}-c-${rowIndex}-${cellIndex}`}
                        className="border-b border-border/40 px-1.5 py-1 align-top"
                      >
                        {renderInline(cell, budget, `${key}-c${rowIndex}-${cellIndex}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        break;
      case "divider":
        nodes.push(<hr key={key} className="my-1.5 border-border/60" />);
        break;
    }
  });

  return (
    <div
      className={cn(
        "math-content max-w-full min-w-0 break-words text-card-foreground [overflow-wrap:anywhere]",
        compact ? "text-[11.5px] leading-snug" : "text-[12.5px] leading-snug",
        className,
      )}
    >
      {nodes.length ? nodes : null}
      {typing && !finished && (
        <span className="wb-typing-caret ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] bg-primary/80" aria-hidden="true" />
      )}
    </div>
  );
}


