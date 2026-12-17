import { describe, expect, it } from "vitest";
import { parseSharedQuizUrl } from "./shared-quiz-link";

const TOKEN = "a".repeat(64);

describe("parseSharedQuizUrl", () => {
  it("parses verified HTTPS app links with context", () => {
    const parsed = parseSharedQuizUrl(
      `https://rutexjupebmaster.vercel.app/shared-quiz/${TOKEN}?conversation=11111111-2222-4333-8444-555555555555&group_invite=${"b".repeat(64)}`,
    );
    expect(parsed).toEqual({
      token: TOKEN,
      path: `/shared-quiz/${TOKEN}?conversation=11111111-2222-4333-8444-555555555555&group_invite=${"b".repeat(64)}`,
      conversationId: "11111111-2222-4333-8444-555555555555",
      groupInviteToken: "b".repeat(64),
    });
  });

  it("parses the custom-scheme fallback", () => {
    const parsed = parseSharedQuizUrl(`com.rutex.jupebmaster://shared-quiz/${TOKEN}`);
    expect(parsed?.token).toBe(TOKEN);
    expect(parsed?.path).toBe(`/shared-quiz/${TOKEN}`);
  });

  it("rejects untrusted hosts and malformed tokens", () => {
    expect(parseSharedQuizUrl(`https://evil.example/shared-quiz/${TOKEN}`)).toBeNull();
    expect(parseSharedQuizUrl(`https://rutexjupebmaster.vercel.app/shared-quiz/nope`)).toBeNull();
    expect(parseSharedQuizUrl(`https://rutexjupebmaster.vercel.app/shared-activity/${TOKEN}`)).toBeNull();
  });
});
