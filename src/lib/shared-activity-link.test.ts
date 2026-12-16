import { describe, expect, it } from "vitest";
import {
  parseSharedActivityUrl,
  SHARED_ACTIVITY_APP_HOST,
} from "./shared-activity-link";
import { GROUP_INVITE_PUBLIC_HOST } from "./group-invite";

const TOKEN = "cd".repeat(32);
const CONVERSATION = "11111111-2222-4333-8444-555555555555";
const INVITE = "ab".repeat(32);

describe("shared activity deep links", () => {
  it("parses an HTTPS link with conversation and group invite context", () => {
    expect(
      parseSharedActivityUrl(
        `https://${GROUP_INVITE_PUBLIC_HOST}/shared-activity/${TOKEN}?conversation=${CONVERSATION}&group_invite=${INVITE}`,
      ),
    ).toEqual({
      token: TOKEN,
      path: `/shared-activity/${TOKEN}?conversation=${CONVERSATION}&group_invite=${INVITE}`,
      conversationId: CONVERSATION,
      groupInviteToken: INVITE,
    });
  });

  it("normalizes uppercase tokens and trailing slashes and accepts custom hosts", () => {
    expect(
      parseSharedActivityUrl(
        `https://shared.example/shared-activity/${TOKEN.toUpperCase()}/`,
        { allowedHosts: ["shared.example"] },
      ),
    ).toEqual({
      token: TOKEN,
      path: `/shared-activity/${TOKEN}`,
      conversationId: null,
      groupInviteToken: null,
    });
  });

  it("parses the custom scheme fallback with query context", () => {
    expect(
      parseSharedActivityUrl(
        `com.rutex.jupebmaster://${SHARED_ACTIVITY_APP_HOST}/${TOKEN}?conversation=${CONVERSATION}`,
      ),
    ).toMatchObject({
      token: TOKEN,
      path: `/shared-activity/${TOKEN}?conversation=${CONVERSATION}`,
      conversationId: CONVERSATION,
      groupInviteToken: null,
    });
  });

  it("drops malformed optional context without rejecting the activity token", () => {
    expect(
      parseSharedActivityUrl(
        `https://${GROUP_INVITE_PUBLIC_HOST}/shared-activity/${TOKEN}?conversation=not-a-uuid&group_invite=bad`,
      ),
    ).toEqual({
      token: TOKEN,
      path: `/shared-activity/${TOKEN}`,
      conversationId: null,
      groupInviteToken: null,
    });
  });

  it("rejects lookalike hosts, insecure links, wrong paths and malformed tokens", () => {
    expect(
      parseSharedActivityUrl(
        `https://${GROUP_INVITE_PUBLIC_HOST}.evil.example/shared-activity/${TOKEN}`,
      ),
    ).toBeNull();
    expect(
      parseSharedActivityUrl(`http://${GROUP_INVITE_PUBLIC_HOST}/shared-activity/${TOKEN}`),
    ).toBeNull();
    expect(
      parseSharedActivityUrl(`https://${GROUP_INVITE_PUBLIC_HOST}/shared-activity/${TOKEN}extra`),
    ).toBeNull();
    expect(
      parseSharedActivityUrl(`https://${GROUP_INVITE_PUBLIC_HOST}/group-invite/${INVITE}`),
    ).toBeNull();
    expect(parseSharedActivityUrl("not a url")).toBeNull();
  });
});
