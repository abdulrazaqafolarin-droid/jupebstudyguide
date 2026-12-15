import { describe, expect, it } from "vitest";
import {
  buildGroupInviteAppUrl,
  buildGroupInviteDownloadPath,
  buildGroupInvitePath,
  GROUP_INVITE_PUBLIC_HOST,
  normalizeGroupInviteProgram,
  normalizeGroupInviteToken,
  parseGroupInviteUrl,
} from "./group-invite";

const TOKEN = "a".repeat(64);

describe("group invite links", () => {
  it("parses a verified HTTPS invite link and keeps the programme", () => {
    expect(
      parseGroupInviteUrl(
        `https://${GROUP_INVITE_PUBLIC_HOST}/group-invite/${TOKEN}?program=jamb`,
      ),
    ).toEqual({
      token: TOKEN,
      program: "jamb",
      path: `/group-invite/${TOKEN}?program=jamb`,
      appUrl: `com.rutex.jupebmaster://group-invite/${TOKEN}?program=jamb`,
    });
  });

  it("accepts a trailing slash, uppercase tokens and an unknown programme safely", () => {
    const target = parseGroupInviteUrl(
      `https://${GROUP_INVITE_PUBLIC_HOST}/group-invite/${TOKEN.toUpperCase()}/?program=unknown`,
    );

    expect(target?.token).toBe(TOKEN);
    expect(target?.program).toBe("jupeb");
  });

  it("parses the custom-scheme fallback", () => {
    expect(
      parseGroupInviteUrl(`com.rutex.jupebmaster://group-invite/${TOKEN}?program=jamb`),
    ).toMatchObject({
      token: TOKEN,
      program: "jamb",
      path: `/group-invite/${TOKEN}?program=jamb`,
    });
  });

  it("rejects lookalike hosts, insecure links and malformed tokens", () => {
    expect(
      parseGroupInviteUrl(
        `https://rutexjupebmaster.vercel.app.evil.example/group-invite/${TOKEN}`,
      ),
    ).toBeNull();
    expect(
      parseGroupInviteUrl(
        `http://${GROUP_INVITE_PUBLIC_HOST}/group-invite/${TOKEN}`,
      ),
    ).toBeNull();
    expect(
      parseGroupInviteUrl(`https://${GROUP_INVITE_PUBLIC_HOST}/group-invite/not-a-token`),
    ).toBeNull();
    expect(
      parseGroupInviteUrl(`https://${GROUP_INVITE_PUBLIC_HOST}/other/${TOKEN}`),
    ).toBeNull();
    expect(parseGroupInviteUrl("not a url")).toBeNull();
  });

  it("builds native, browser and download URLs from the same token", () => {
    expect(buildGroupInvitePath(TOKEN, "jamb")).toBe(
      `/group-invite/${TOKEN}?program=jamb`,
    );
    expect(buildGroupInviteDownloadPath(TOKEN, "jamb")).toBe(
      `/download?invite=${TOKEN}&program=jamb`,
    );
    expect(buildGroupInviteAppUrl(TOKEN, "jupeb")).toBe(
      `com.rutex.jupebmaster://group-invite/${TOKEN}?program=jupeb`,
    );
  });

  it("normalizes only real invite tokens and programmes", () => {
    expect(normalizeGroupInviteToken(`  ${TOKEN.toUpperCase()}  `)).toBe(TOKEN);
    expect(normalizeGroupInviteToken("abc")).toBeNull();
    expect(normalizeGroupInviteProgram("jamb")).toBe("jamb");
    expect(normalizeGroupInviteProgram("other")).toBe("jupeb");
    expect(buildGroupInvitePath("bad", "jamb")).toBe("");
  });
});
