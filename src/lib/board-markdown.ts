/**
 * A small, safe markdown subset for board notes.
 *
 * The board never injects model HTML. Everything is parsed into typed tokens
 * and rendered as React elements. It understands the emphasis, maths and
 * annotation grammar the tutor prompt asks for, plus the block structure a
 * copied explanation may contain (headings, lists, tables, quotes, code).
 */

export type BoardInline =
  | { type: "text"; text: string }
  | { type: "break" }
  | { type: "strong"; children: BoardInline[] }
  | { type: "em"; children: BoardInline[] }
  | { type: "strike"; children: BoardInline[] }
  | { type: "underline"; children: BoardInline[] }
  | { type: "code"; text: string }
  | { type: "math"; latex: string }
  | { type: "mark"; children: BoardInline[]; color?: string }
  | { type: "color"; children: BoardInline[]; color: string }
  | { type: "circle"; children: BoardInline[]; color?: string }
  | { type: "box"; children: BoardInline[]; color?: string }
  | { type: "check"; children: BoardInline[] }
  | { type: "cross"; children: BoardInline[] }
  | { type: "sub"; children: BoardInline[] }
  | { type: "sup"; children: BoardInline[] }
  | { type: "link"; children: BoardInline[]; href: string };

export type BoardBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; children: BoardInline[] }
  | { type: "paragraph"; children: BoardInline[] }
  | { type: "list"; ordered: boolean; items: BoardInline[][] }
  | { type: "quote"; children: BoardInline[] }
  | { type: "code"; language: string; code: string }
  | { type: "math"; latex: string }
  | { type: "table"; headers: BoardInline[][]; rows: BoardInline[][][] }
  | { type: "divider" };

const COLOR = /^#[0-9a-f]{3,8}$/i;

function pushText(output: BoardInline[], text: string): void {
  if (!text) return;
  const last = output[output.length - 1];
  if (last?.type === "text") {
    last.text += text;
  } else {
    output.push({ type: "text", text });
  }
}

function findClosing(text: string, delimiter: string, from: number): number {
  let index = from;
  while (index < text.length) {
    const found = text.indexOf(delimiter, index);
    if (found < 0) return -1;
    // A delimiter escaped with a backslash is literal content.
    let backslashes = 0;
    for (let cursor = found - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) {
      backslashes += 1;
    }
    if (backslashes % 2 === 0) return found;
    index = found + delimiter.length;
  }
  return -1;
}

function findBracketClose(text: string, from: number): number {
  let depth = 0;
  for (let index = from; index < text.length; index += 1) {
    if (text[index] === "[" && text[index - 1] !== "\\") depth += 1;
    else if (text[index] === "]" && text[index - 1] !== "\\") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function trimMath(latex: string): string {
  return latex.trim().replace(/^\$+|\$+$/g, "").trim();
}

/**
 * Parses inline marks. Unknown or unclosed delimiters stay literal, so a
 * half-streamed note never disappears while the model is still writing.
 */
export function parseBoardInline(input: string): BoardInline[] {
  const output: BoardInline[] = [];
  let index = 0;

  while (index < input.length) {
    const rest = input.slice(index);

    // Escaped character.
    if (rest.startsWith("\\") && index + 1 < input.length) {
      const next = input[index + 1];
      if (next === "$" || next === "*" || next === "_" || next === "`" || next === "\\") {
        pushText(output, next);
        index += 2;
        continue;
      }
      pushText(output, "\\");
      index += 1;
      continue;
    }

    // Display maths embedded in a single line.
    if (rest.startsWith("$$")) {
      const close = findClosing(input, "$$", index + 2);
      if (close >= 0) {
        const latex = trimMath(input.slice(index + 2, close));
        if (latex) output.push({ type: "math", latex });
        index = close + 2;
        continue;
      }
    }

    // Inline maths.
    if (rest.startsWith("$")) {
      const close = findClosing(input, "$", index + 1);
      if (close > index + 1) {
        const latex = trimMath(input.slice(index + 1, close));
        if (latex) output.push({ type: "math", latex });
        index = close + 1;
        continue;
      }
    }

    // Strong.
    if (rest.startsWith("**") || rest.startsWith("__")) {
      const delimiter = rest.slice(0, 2);
      const close = findClosing(input, delimiter, index + 2);
      if (close > index + 2) {
        output.push({
          type: "strong",
          children: parseBoardInline(input.slice(index + 2, close)),
        });
        index = close + 2;
        continue;
      }
    }

    // Strike and underline.
    if (rest.startsWith("~~") || rest.startsWith("++")) {
      const delimiter = rest.slice(0, 2);
      const close = findClosing(input, delimiter, index + 2);
      if (close > index + 2) {
        output.push({
          type: delimiter === "~~" ? "strike" : "underline",
          children: parseBoardInline(input.slice(index + 2, close)),
        });
        index = close + 2;
        continue;
      }
    }

    // Emphasis. Avoid turning snake_case into emphasis.
    if (rest.startsWith("*") || (rest.startsWith("_") && (index === 0 || /\s/.test(input[index - 1])))) {
      const delimiter = rest[0];
      const close = findClosing(input, delimiter, index + 1);
      if (close > index + 1) {
        output.push({
          type: "em",
          children: parseBoardInline(input.slice(index + 1, close)),
        });
        index = close + 1;
        continue;
      }
    }

    // Inline code.
    if (rest.startsWith("`")) {
      const close = input.indexOf("`", index + 1);
      if (close > index + 1) {
        output.push({ type: "code", text: input.slice(index + 1, close) });
        index = close + 1;
        continue;
      }
    }

    // Highlight shorthand.
    if (rest.startsWith("==")) {
      const close = findClosing(input, "==", index + 2);
      if (close > index + 2) {
        output.push({
          type: "mark",
          children: parseBoardInline(input.slice(index + 2, close)),
        });
        index = close + 2;
        continue;
      }
    }

    // Links. Only http(s) links are kept; everything else renders as text.
    if (rest.startsWith("[")) {
      const close = findBracketClose(input, index);
      if (close > index) {
        const inner = input.slice(index + 1, close);
        const after = input.slice(close + 1);
        if (after.startsWith("(")) {
          const paren = after.indexOf(")");
          if (paren > 0) {
            const href = after.slice(1, paren).trim();
            if (/^https?:\/\//i.test(href)) {
              output.push({
                type: "link",
                href,
                children: parseBoardInline(inner),
              });
              index = close + 1 + paren + 1;
              continue;
            }
          }
        }

        // Annotation tags: [tag:content] or [tag=#hex:content].
        const tagMatch = inner.match(/^([a-zA-Z]+)(?:\s*=\s*(#[0-9a-f]{3,8}))?\s*:\s*([\s\S]*)$/i);
        if (tagMatch) {
          const tag = tagMatch[1].toLowerCase();
          const color = tagMatch[2] && COLOR.test(tagMatch[2]) ? tagMatch[2] : undefined;
          const content = tagMatch[3];
          if (content) {
            const children = parseBoardInline(content);
            switch (tag) {
              case "mark":
                output.push({ type: "mark", children, ...(color ? { color } : {}) });
                index = close + 1;
                continue;
              case "color":
                if (color) {
                  output.push({ type: "color", children, color });
                  index = close + 1;
                  continue;
                }
                break;
              case "circle":
                output.push({ type: "circle", children, ...(color ? { color } : {}) });
                index = close + 1;
                continue;
              case "box":
              case "rectangle":
                output.push({ type: "box", children, ...(color ? { color } : {}) });
                index = close + 1;
                continue;
              case "check":
                output.push({ type: "check", children });
                index = close + 1;
                continue;
              case "cross":
                output.push({ type: "cross", children });
                index = close + 1;
                continue;
              case "sub":
                output.push({ type: "sub", children });
                index = close + 1;
                continue;
              case "sup":
                output.push({ type: "sup", children });
                index = close + 1;
                continue;
              default:
                break;
            }
          }
        }
      }
    }

    // A soft line break. Block parsing normally consumes newlines first.
    if (rest.startsWith("\n")) {
      output.push({ type: "break" });
      index += 1;
      continue;
    }

    pushText(output, input[index]);
    index += 1;
  }

  return output;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableDivider(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

/** Parses the block subset used by board notes and copied explanations. */
export function parseBoardMarkdown(raw: string): BoardBlock[] {
  const text = (raw ?? "").replace(/\r\n?/g, "\n");
  if (!text.trim()) return [];
  const lines = text.split("\n");
  const blocks: BoardBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }

    // Fenced code.
    const fence = trimmed.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fence) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index].trim())) {
        code.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language: fence[1] || "", code: code.join("\n") });
      continue;
    }

    // Display maths block.
    if (trimmed.startsWith("$$")) {
      const after = trimmed.slice(2);
      if (after.endsWith("$$") && after.length > 2) {
        blocks.push({ type: "math", latex: trimMath(after.slice(0, -2)) });
        index += 1;
        continue;
      }
      const body: string[] = [];
      let cursor = index + 1;
      let closed = false;
      while (cursor < lines.length) {
        const current = lines[cursor].trim();
        if (current.endsWith("$$")) {
          body.push(current.slice(0, -2));
          closed = true;
          cursor += 1;
          break;
        }
        body.push(lines[cursor]);
        cursor += 1;
      }
      if (closed) {
        blocks.push({ type: "math", latex: trimMath(body.join("\n")) });
        index = cursor;
        continue;
      }
    }

    const bracketMath = trimmed.match(/^\\\[(.+?)\\\]$/);
    if (bracketMath) {
      blocks.push({ type: "math", latex: bracketMath[1].trim() });
      index += 1;
      continue;
    }

    // Heading.
    const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      blocks.push({
        type: "heading",
        level: Math.min(4, heading[1].length) as 1 | 2 | 3 | 4,
        children: parseBoardInline(heading[2]),
      });
      index += 1;
      continue;
    }

    // Divider.
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "divider" });
      index += 1;
      continue;
    }

    // Table.
    if (trimmed.includes("|") && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      const headers = splitTableRow(trimmed).map(parseBoardInline);
      const rows: BoardInline[][][] = [];
      index += 2;
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(splitTableRow(lines[index]).map(parseBoardInline));
        index += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Quote.
    if (trimmed.startsWith(">")) {
      const quote: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith(">")) {
        quote.push(lines[index].trim().replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "quote", children: parseBoardInline(quote.join(" ")) });
      continue;
    }

    // List.
    const listMatch = trimmed.match(/^([-*+•]|\d+[.)])\s+(.*)$/);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1]);
      const items: BoardInline[][] = [];
      while (index < lines.length) {
        const current = lines[index].trim();
        const match = current.match(/^([-*+•]|\d+[.)])\s+(.*)$/);
        if (!match) break;
        items.push(parseBoardInline(match[2]));
        index += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    // Paragraph: join consecutive plain lines until a blank/special line.
    const paragraph: string[] = [trimmed];
    index += 1;
    while (index < lines.length) {
      const current = lines[index].trim();
      if (
        !current ||
        /^#{1,4}\s+/.test(current) ||
        /^```/.test(current) ||
        /^>\s?/.test(current) ||
        /^([-*+•]|\d+[.)])\s+/.test(current) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(current) ||
        current.startsWith("$$") ||
        /^\\\[/.test(current) ||
        (current.includes("|") && index + 1 < lines.length && isTableDivider(lines[index + 1]))
      ) {
        break;
      }
      paragraph.push(current);
      index += 1;
    }
    blocks.push({ type: "paragraph", children: parseBoardInline(paragraph.join(" ")) });
  }

  return blocks;
}

/** Flattens tokens to plain text for narration, search and selection. */
export function inlinePlainText(tokens: BoardInline[]): string {
  return tokens
    .map((token) => {
      switch (token.type) {
        case "text":
          return token.text;
        case "code":
          return token.text;
        case "math":
          return token.latex;
        case "break":
          return "\n";
        default:
          return inlinePlainText(token.children);
      }
    })
    .join("");
}

export function blocksPlainText(blocks: BoardBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "heading":
        case "paragraph":
        case "quote":
          return inlinePlainText(block.children);
        case "list":
          return block.items.map(inlinePlainText).join(" ");
        case "code":
          return block.code;
        case "math":
          return block.latex;
        case "table":
          return [
            block.headers.map(inlinePlainText).join(" "),
            ...block.rows.map((row) => row.map(inlinePlainText).join(" ")),
          ].join(" ");
        case "divider":
          return "";
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}

export function countInlineChars(tokens: BoardInline[]): number {
  return Array.from(inlinePlainText(tokens)).length;
}
