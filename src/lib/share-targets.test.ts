import { describe, expect, it } from "vitest";
import { buildShareTargets } from "./share-targets";

const url = "https://rutex.example/shared-quiz/abc123";
const title = "Physics · 2023 CBT Practice";

describe("buildShareTargets", () => {
  const targets = buildShareTargets({ title, url, text: "Beat me at this CBT:" });
  const byId = Object.fromEntries(targets.map((t) => [t.id, t]));

  it("builds a WhatsApp deep link with the encoded text and url", () => {
    expect(byId.whatsapp.href).toBe(
      `https://wa.me/?text=${encodeURIComponent(`Beat me at this CBT: ${url}`)}`,
    );
  });

  it("builds a Telegram share link with url and text params", () => {
    expect(byId.telegram.href).toContain("https://t.me/share/url?url=");
    expect(byId.telegram.href).toContain(encodeURIComponent(url));
  });

  it("builds an X intent link carrying the url", () => {
    expect(byId.x.href).toContain("https://twitter.com/intent/tweet?text=");
    expect(decodeURIComponent(byId.x.href)).toContain(url);
  });

  it("builds an email link with subject and body", () => {
    expect(byId.email.href).toBe(
      `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`Beat me at this CBT: ${url}`)}`,
    );
  });

  it("builds an SMS link with the url in the body", () => {
    expect(byId.sms.href).toBe(`sms:?&body=${encodeURIComponent(`Beat me at this CBT: ${url}`)}`);
  });
});
