import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface Hsl {
  h: number;
  s: number;
  l: number;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const CSS = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");

function extractBlock(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing ${selector} block in src/index.css`);
  const brace = css.indexOf("{", start);
  let depth = 0;
  for (let index = brace; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(brace + 1, index);
    }
  }
  throw new Error(`Unclosed ${selector} block in src/index.css`);
}

function parseHslTokens(block: string): Record<string, Hsl> {
  const tokens: Record<string, Hsl> = {};
  for (const line of block.split("\n")) {
    const match = /--([\w-]+):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*;/.exec(line);
    if (!match) continue;
    tokens[match[1]] = {
      h: Number(match[2]),
      s: Number(match[3]),
      l: Number(match[4]),
    };
  }
  return tokens;
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const saturation = s / 100;
  const lightness = l / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = (h / 60) % 2;
  const second = chroma * (1 - Math.abs(sector - 1));
  const match = lightness - chroma / 2;

  let rgb: [number, number, number];
  if (h < 60) rgb = [chroma, second, 0];
  else if (h < 120) rgb = [second, chroma, 0];
  else if (h < 180) rgb = [0, chroma, second];
  else if (h < 240) rgb = [0, second, chroma];
  else if (h < 300) rgb = [second, 0, chroma];
  else rgb = [chroma, 0, second];

  return {
    r: Math.round((rgb[0] + match) * 255),
    g: Math.round((rgb[1] + match) * 255),
    b: Math.round((rgb[2] + match) * 255),
  };
}

function relativeLuminance({ r, g, b }: Rgb): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(foreground: Hsl, background: Hsl): number {
  const first = relativeLuminance(hslToRgb(foreground));
  const second = relativeLuminance(hslToRgb(background));
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

const light = parseHslTokens(extractBlock(CSS, ":root"));
const dark = parseHslTokens(extractBlock(CSS, ".dark"));
const lightScope = parseHslTokens(extractBlock(CSS, ".theme-scope-light"));
const darkScope = parseHslTokens(extractBlock(CSS, ".theme-scope-dark"));

const TEXT_PAIRS: Array<[string, string]> = [
  ["background", "foreground"],
  ["card", "card-foreground"],
  ["popover", "popover-foreground"],
  ["background", "muted-foreground"],
  ["muted", "muted-foreground"],
  ["card", "muted-foreground"],
  ["primary", "primary-foreground"],
  ["accent", "accent-foreground"],
  ["destructive", "destructive-foreground"],
  ["background", "primary"],
  ["background", "accent"],
  ["background", "destructive"],
];

describe("design token contrast", () => {
  for (const [theme, tokens] of [["light", light], ["dark", dark]] as const) {
    for (const [background, foreground] of TEXT_PAIRS) {
      it(`${theme}: ${foreground} on ${background} meets WCAG AA`, () => {
        expect(tokens[background], `missing --${background}`).toBeDefined();
        expect(tokens[foreground], `missing --${foreground}`).toBeDefined();
        const ratio = contrastRatio(tokens[foreground], tokens[background]);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("scoped onboarding previews mirror the active light and dark tokens", () => {
    for (const key of ["background", "foreground", "card", "card-foreground", "border", "primary", "primary-foreground", "muted-foreground", "accent"]) {
      expect(lightScope[key], `light preview --${key}`).toEqual(light[key]);
      expect(darkScope[key], `dark preview --${key}`).toEqual(dark[key]);
    }
  });
});
