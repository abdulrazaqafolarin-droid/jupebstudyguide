import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  COMPANION_NAME,
  COMPANION_OPEN_EVENT,
  COMPANION_INTRO_KEY,
  WHITEBOARD_TUTOR_PROMPT,
  buildCompanionGreeting,
  buildCompanionSystemPrompt,
  companionPageLabel,
  getCompanionPage,
  getCompanionQuickActions,
  getFirstName,
  getTimeOfDay,
  hasSeenCompanionIntro,
  markCompanionIntroSeen,
  openCompanion,
  type CompanionContext,
} from "./companion";

function context(overrides: Partial<CompanionContext> = {}): CompanionContext {
  return {
    programId: "jupeb",
    page: "home",
    pathname: "/",
    displayName: null,
    timeOfDay: "morning",
    ...overrides,
  };
}

describe("companion context", () => {
  it("splits the day at the hour boundaries", () => {
    const at = (hour: number, minute = 0) => new Date(2026, 0, 1, hour, minute);

    expect(getTimeOfDay(at(0))).toBe("morning");
    expect(getTimeOfDay(at(11, 59))).toBe("morning");
    expect(getTimeOfDay(at(12))).toBe("afternoon");
    expect(getTimeOfDay(at(16, 59))).toBe("afternoon");
    expect(getTimeOfDay(at(17))).toBe("evening");
    expect(getTimeOfDay(at(20, 59))).toBe("evening");
    expect(getTimeOfDay(at(21))).toBe("night");
    expect(getTimeOfDay(at(23, 59))).toBe("night");
  });

  it("maps JUPEB and JAMB paths onto the same page model", () => {
    const cases: Array<[string, string]> = [
      ["/", "home"],
      ["/jamb", "home"],
      ["/past-questions", "questions"],
      ["/practice/biology", "questions"],
      ["/jamb/past-questions", "questions"],
      ["/jamb/practice/chemistry", "questions"],
      ["/chat", "chat"],
      ["/study-chat", "chat"],
      ["/jamb/ai", "chat"],
      ["/leaderboard", "leaderboard"],
      ["/jamb/leaderboard", "leaderboard"],
      ["/profile", "profile"],
      ["/jamb/settings", "profile"],
      ["/stats", "stats"],
      ["/jamb/stats", "stats"],
      ["/syllabus", "syllabus"],
      ["/jamb/30-day-syllabus", "syllabus"],
      ["/whiteboard", "whiteboard"],
      ["/jamb/whiteboard", "whiteboard"],
      ["/achievements", "achievements"],
      ["/jamb/achievements", "achievements"],
      ["/friends", "other"],
      ["/jambfx", "other"],
    ];

    for (const [pathname, page] of cases) {
      expect(getCompanionPage(pathname), pathname).toBe(page);
    }
  });

  it("labels every page in plain student language", () => {
    expect(companionPageLabel("home")).toBe("the home screen");
    expect(companionPageLabel("whiteboard")).toBe("the whiteboard");
    expect(companionPageLabel("other")).toBe("Rutex");
  });
});

describe("companion identity", () => {
  it("uses only the first name, trimmed and bounded", () => {
    expect(getFirstName(undefined)).toBeNull();
    expect(getFirstName("")).toBeNull();
    expect(getFirstName("   ")).toBeNull();
    expect(getFirstName("  Amina   Bello  ")).toBe("Amina");
    expect(getFirstName("A".repeat(40))).toHaveLength(24);
  });

  it("greets with the time of day and an optional name", () => {
    const named = buildCompanionGreeting(
      context({ timeOfDay: "evening", displayName: "Amina Bello" }),
    );
    expect(named).toContain("Good evening, Amina");
    expect(named).toContain(COMPANION_NAME);

    const late = buildCompanionGreeting(context({ timeOfDay: "night", displayName: null }));
    expect(late).toContain("Still up");
    expect(late).not.toContain(",");
  });

  it("tailors the greeting to where the student is", () => {
    expect(buildCompanionGreeting(context({ page: "questions" }))).toMatch(/next step/i);
    expect(buildCompanionGreeting(context({ page: "whiteboard" }))).toMatch(/check your working/i);
    expect(buildCompanionGreeting(context({ page: "stats" }))).toMatch(/plan for today/i);
    expect(buildCompanionGreeting(context({ page: "leaderboard" }))).toMatch(/working on/i);
  });
});

describe("companion quick actions", () => {
  const pages: CompanionContext["page"][] = [
    "home",
    "questions",
    "chat",
    "stats",
    "achievements",
    "whiteboard",
    "profile",
  ];

  it("keeps every action actionable and uniquely identified", () => {
    for (const programId of ["jupeb", "jamb"] as const) {
      for (const page of pages) {
        const actions = getCompanionQuickActions(context({ programId, page }));
        const ids = actions.map((action) => action.id);
        expect(new Set(ids).size, `${programId}/${page}`).toBe(ids.length);
        expect(actions.length).toBeGreaterThan(0);

        for (const action of actions) {
          expect(action.label.length).toBeGreaterThan(0);
          expect(action.description.length).toBeGreaterThan(0);
          // An action either navigates or prompts the tutor, never both silently.
          expect(Boolean(action.to) !== Boolean(action.prompt), `${programId}/${page}/${action.id}`).toBe(true);
        }
      }
    }
  });

  it("keeps JAMB destinations inside the JAMB workspace", () => {
    for (const page of pages) {
      const actions = getCompanionQuickActions(context({ programId: "jamb", page }));
      for (const action of actions) {
        if (action.to) expect(action.to.startsWith("/jamb/"), `${page}/${action.id}`).toBe(true);
      }
    }
  });

  it("keeps JUPEB destinations out of the JAMB workspace", () => {
    for (const page of pages) {
      const actions = getCompanionQuickActions(context({ programId: "jupeb", page }));
      for (const action of actions) {
        if (action.to) expect(action.to.startsWith("/jamb/"), `${page}/${action.id}`).toBe(false);
      }
    }
  });

  it("routes revision to the bookmark list that actually exists", () => {
    for (const programId of ["jupeb", "jamb"] as const) {
      const saved = getCompanionQuickActions(context({ programId, page: "home" })).find(
        (action) => action.id === "saved",
      );
      expect(saved?.to).toBe(
        programId === "jamb" ? "/jamb/past-questions?view=bookmarks" : "/past-questions?view=bookmarks",
      );
    }
  });

  it("links JUPEB due review to the real queue and keeps JAMB in its study screen", () => {
    const jupeb = getCompanionQuickActions(context({ programId: "jupeb", page: "home" })).find(
      (action) => action.id === "due-review",
    );
    expect(jupeb?.to).toBe("/review");

    const jamb = getCompanionQuickActions(context({ programId: "jamb", page: "home" })).find(
      (action) => action.id === "due-review",
    );
    expect(jamb).toBeUndefined();
  });

  it("only asks for a snapshot where the board is visible", () => {
    const boardActions = getCompanionQuickActions(context({ page: "whiteboard" }));
    expect(boardActions.some((action) => action.includeSnapshot)).toBe(true);

    for (const page of pages.filter((entry) => entry !== "whiteboard")) {
      for (const action of getCompanionQuickActions(context({ page }))) {
        expect(action.includeSnapshot, `${page}/${action.id}`).toBeUndefined();
      }
    }
  });
});

describe("companion prompts", () => {
  it("tells the tutor where the student is and which programme, without a name", () => {
    const prompt = buildCompanionSystemPrompt("Base system prompt.", context({
      programId: "jamb",
      page: "whiteboard",
      displayName: "Amina Bello",
    }));

    expect(prompt.startsWith("Base system prompt.")).toBe(true);
    expect(prompt).not.toContain("Amina");
    expect(prompt).toContain("a student");
    expect(prompt).toContain("JAMB workspace");
    expect(prompt).toContain("the whiteboard");
    expect(prompt).toContain(COMPANION_NAME);
    // The base prompt must survive intact underneath the persona.
    expect(prompt).toContain("Base system prompt.");
  });

  it("falls back gracefully when the name is unknown", () => {
    const prompt = buildCompanionSystemPrompt("Base.", context({ displayName: "   " }));
    expect(prompt).toContain("a student");
  });

  it("instructs the whiteboard tutor to reason from a visible snapshot only", () => {
    expect(WHITEBOARD_TUTOR_PROMPT).toMatch(/snapshot/i);
    expect(WHITEBOARD_TUTOR_PROMPT).toMatch(/never claim to see/i);
    expect(WHITEBOARD_TUTOR_PROMPT).toMatch(/first incorrect or missing step/i);
  });
});

describe("companion events and intro state", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation((key) => store.get(key) ?? null);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key, value) => {
      store.set(key, String(value));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens the companion through the shared window event", () => {
    const listener = vi.fn();
    window.addEventListener(COMPANION_OPEN_EVENT, listener);
    openCompanion();
    window.removeEventListener(COMPANION_OPEN_EVENT, listener);

    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0][0] as CustomEvent).type).toBe(COMPANION_OPEN_EVENT);
  });

  it("remembers that the intro was seen", () => {
    expect(hasSeenCompanionIntro()).toBe(false);
    markCompanionIntroSeen();
    expect(store.get(COMPANION_INTRO_KEY)).toBe("1");
    expect(hasSeenCompanionIntro()).toBe(true);
  });

  it("treats unreadable storage as seen instead of blocking the companion", () => {
    vi.mocked(Storage.prototype.getItem).mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.mocked(Storage.prototype.setItem).mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(hasSeenCompanionIntro()).toBe(true);
    expect(() => markCompanionIntroSeen()).not.toThrow();
  });
});
