import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const vercelConfig = JSON.parse(
  readFileSync(resolve(process.cwd(), "vercel.json"), "utf8"),
) as {
  headers: Array<{
    source: string;
    headers: Array<{ key: string; value: string }>;
  }>;
};

const indexHtml = readFileSync(resolve(process.cwd(), "index.html"), "utf8");

function findHeaderCsp(): string {
  const wildcard = vercelConfig.headers.find((entry) => entry.source === "/(.*)");
  return (
    wildcard?.headers.find(
      (header) => header.key === "Content-Security-Policy",
    )?.value ?? ""
  );
}

function findHeader(source: string, key: string): string {
  const entry = vercelConfig.headers.find((header) => header.source === source);
  return entry?.headers.find((header) => header.key === key)?.value ?? "";
}

function findMetaCsp(): string {
  return (
    indexHtml.match(
      /http-equiv="Content-Security-Policy" content="([^"]+)"/,
    )?.[1] ?? ""
  );
}

function directive(csp: string, name: string): string {
  return (
    csp
      .split(";")
      .map((part) => part.trim())
      .find((part) => part === name || part.startsWith(`${name} `)) ?? ""
  );
}

describe("content security policy", () => {
  it("allows Supabase realtime WebSockets in both the Vercel header and meta tag", () => {
    const headerCsp = findHeaderCsp();
    const metaCsp = findMetaCsp();

    expect(headerCsp).not.toBe("");
    expect(metaCsp).not.toBe("");

    for (const csp of [headerCsp, metaCsp]) {
      const connectSrc = directive(csp, "connect-src");
      expect(connectSrc).toContain("https://gzyczowqqywesqhqqpdi.supabase.co");
      expect(connectSrc).toContain("wss://gzyczowqqywesqhqqpdi.supabase.co");
      expect(connectSrc).not.toContain("*.supabase.co");
      expect(connectSrc).not.toContain("ws://");
    }
  });

  it("keeps the header CSP aligned with the app's asset, font, and worker needs", () => {
    const headerCsp = findHeaderCsp();

    expect(directive(headerCsp, "script-src")).not.toContain(
      "https://cdnjs.cloudflare.com",
    );
    expect(directive(headerCsp, "script-src")).not.toContain("'unsafe-inline'");
    expect(directive(headerCsp, "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(headerCsp, "connect-src")).not.toContain("*.googleapis.com");
    expect(indexHtml).toContain('<script src="/boot.js"></script>');
    expect(indexHtml).not.toMatch(/<script>\s*\n/);
    expect(directive(headerCsp, "style-src")).toContain(
      "https://fonts.googleapis.com",
    );
    expect(directive(headerCsp, "font-src")).toContain(
      "https://fonts.gstatic.com",
    );
    // KaTeX fonts are inlined by Vite as data: URLs; blocking them makes
    // equations fall back to missing glyphs on iOS Safari.
    expect(directive(headerCsp, "font-src")).toContain("data:");
    expect(directive(findMetaCsp(), "font-src")).toContain("data:");
    expect(directive(headerCsp, "worker-src")).toContain("blob:");
  });

  it("allows the PDF/OCR worker CDN and in-app camera needed for web parity", () => {
    for (const csp of [findHeaderCsp(), findMetaCsp()]) {
      expect(directive(csp, "script-src")).toContain("https://cdn.jsdelivr.net");
      expect(directive(csp, "connect-src")).toContain("https://cdn.jsdelivr.net");
      expect(directive(csp, "worker-src")).toContain("https://cdn.jsdelivr.net");
    }
    expect(findHeader("/(.*)", "Permissions-Policy")).toContain("camera=(self)");
  });

  it("keeps HTML fresh while hashing assets for long-term caching", () => {
    expect(findHeader("/assets/(.*)", "Cache-Control")).toContain("immutable");
    expect(findHeader("/", "Cache-Control")).toContain("must-revalidate");
    expect(findHeader("/index.html", "Cache-Control")).toContain("must-revalidate");
    expect(findHeader("/sw.js", "Cache-Control")).toContain("no-store");
  });
});
