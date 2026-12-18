import { describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import type { StudyQuestion } from "@/types/study-questions";
import type { JambQuestion } from "@/lib/jamb-question-service";
import {
  buildJambActivitySnapshot,
  buildJupebActivitySnapshot,
  buildSharedActivityAppUrl,
  buildSharedActivityPath,
  buildSharedActivityUrl,
  normalizeSharedActivitySnapshot,
  normalizeSharedActivityToken,
  ownerFromUser,
  resolveSharedActivityOrigin,
} from "./shared-activity";

const TOKEN = "ab".repeat(32);

const objectiveQuestion: StudyQuestion = {
  id: "jupeb-q1",
  subject: "physics",
  year: 2024,
  category: "objective",
  topic: "Projectiles",
  question: "What stays constant during projectile motion?",
  options: [
    { label: "A", text: "Vertical velocity" },
    { label: "B", text: "Horizontal velocity" },
  ],
  correctAnswer: "B",
  explanation: "Gravity only acts vertically.",
};

const theoryQuestion: StudyQuestion = {
  id: "jupeb-q2",
  subject: "physics",
  year: 2024,
  category: "theory",
  topic: "Motion",
  question: "Derive the equation of motion.",
  answerGuide: "Use v = u + at.",
};

const jambQuestion = {
  id: "jamb-q1",
  subject: "physics",
  year: 2025,
  category: "objective",
  topic: "Optics",
  question: "Which colour has the longest wavelength?",
  options: [
    { label: "A", text: "Blue" },
    { label: "B", text: "Red" },
  ],
  sortOrder: 1,
  imageUrls: [],
  sourceReference: "JAMB 2025 Q4",
} as JambQuestion;

describe("shared year-activity snapshots", () => {
  it("captures every solved JUPEB question, selection, correctness and AI chat", () => {
    const snapshot = buildJupebActivitySnapshot({
      questions: [objectiveQuestion, theoryQuestion],
      subject: "physics",
      subjectLabel: "Physics",
      year: 2024,
      category: "objective",
      answers: { "jupeb-q1": "A", "jupeb-q2": "  My derivation  " },
      results: [
        { questionId: "jupeb-q1", answer: "A", isCorrect: false, isGradable: true },
        { questionId: "jupeb-q2", answer: "  My derivation  ", isCorrect: false, isGradable: false },
      ],
      aiChats: {
        "jupeb-q1": [
          { role: "user", content: "  Why not A?  " },
          { role: "assistant", content: "  Because horizontal motion is unchanged.  " },
          { role: "assistant", content: "   " },
        ],
      },
      owner: { id: "owner-1", displayName: "Ada", avatarUrl: null },
      title: "Physics 2024 · Objective",
    });

    expect(snapshot.examProgramId).toBe("jupeb");
    expect(snapshot.questions).toHaveLength(2);
    expect(snapshot.questions[0]).toMatchObject({
      id: "jupeb-q1",
      number: 1,
      selectedAnswer: "A",
      correctAnswer: "B",
      isCorrect: false,
      isGradable: true,
      explanation: "Gravity only acts vertically.",
    });
    expect(snapshot.questions[1]).toMatchObject({
      id: "jupeb-q2",
      number: 2,
      selectedAnswer: "  My derivation  ",
      theoryAnswer: "  My derivation  ",
      isGradable: false,
      answerGuide: "Use v = u + at.",
    });
    // Theory work is retained but does not inflate gradable or correct counts.
    expect(snapshot.stats).toEqual({ total: 2, answered: 2, gradable: 1, correct: 0 });
    expect(snapshot.aiChats).toEqual({
      "jupeb-q1": [
        { role: "user", content: "Why not A?" },
        { role: "assistant", content: "Because horizontal motion is unchanged." },
      ],
    });
  });

  it("does not mark unanswered JUPEB questions as wrong", () => {
    const snapshot = buildJupebActivitySnapshot({
      questions: [objectiveQuestion],
      subject: "physics",
      subjectLabel: "Physics",
      year: 2024,
      category: "objective",
      answers: {},
      // A submitted quiz can include a false `isCorrect` for an empty answer.
      results: [{ questionId: "jupeb-q1", answer: "", isCorrect: false, isGradable: true }],
      owner: { id: "owner-1", displayName: "Ada", avatarUrl: null },
      title: "Physics 2024 · Objective",
    });

    expect(snapshot.questions[0].selectedAnswer).toBeNull();
    expect(snapshot.questions[0].isCorrect).toBeNull();
    expect(snapshot.stats).toEqual({ total: 1, answered: 0, gradable: 0, correct: 0 });
    // The unattempted question must not leak the checked answer key or explanation.
    expect(snapshot.questions[0].correctAnswer).toBeNull();
    expect(snapshot.questions[0].explanation).toBeNull();
    expect(snapshot.questions[0].answerGuide).toBeNull();
    expect(snapshot.questions[0].isGradable).toBe(false);
  });

  it("keeps only verified JAMB answer keys and flags ungraded feedback", () => {
    const snapshot = buildJambActivitySnapshot({
      questions: [jambQuestion, { ...jambQuestion, id: "jamb-q2" }],
      subject: "physics",
      subjectLabel: "Physics",
      year: 2025,
      answers: { "jamb-q1": "A", "jamb-q2": "B" },
      feedbacks: {
        "jamb-q1": {
          gradable: true,
          isCorrect: false,
          correctOption: "B",
          explanation: "Red scatters least.",
          explanationImages: ["https://example.com/red.png"],
        },
        "jamb-q2": { gradable: false },
      },
      aiChats: {
        "jamb-q1": [{ role: "assistant", content: "Check the spectrum." }],
      },
      owner: { id: "owner-1", displayName: "Tunde", avatarUrl: "https://example.com/a.png" },
      title: "Physics 2025",
    });

    expect(snapshot.examProgramId).toBe("jamb");
    expect(snapshot.questions[0]).toMatchObject({
      selectedAnswer: "A",
      correctAnswer: "B",
      isCorrect: false,
      isGradable: true,
      explanation: "Red scatters least.",
      sourceReference: "JAMB 2025 Q4",
    });
    expect(snapshot.questions[1]).toMatchObject({
      selectedAnswer: "B",
      correctAnswer: null,
      isCorrect: null,
      isGradable: false,
    });
    expect(snapshot.stats).toEqual({ total: 2, answered: 2, gradable: 1, correct: 0 });
    expect(snapshot.aiChats["jamb-q1"]).toHaveLength(1);
  });

  it("hides a JAMB key when the question was never attempted", () => {
    const snapshot = buildJambActivitySnapshot({
      questions: [jambQuestion],
      subject: "physics",
      subjectLabel: "Physics",
      year: 2025,
      answers: {},
      feedbacks: {
        "jamb-q1": {
          gradable: true,
          isCorrect: false,
          correctOption: "B",
          explanation: "Red scatters least.",
        },
      },
      owner: { id: "owner-1", displayName: "Tunde", avatarUrl: null },
      title: "Physics 2025",
    });

    expect(snapshot.questions[0]).toMatchObject({
      selectedAnswer: null,
      correctAnswer: null,
      isCorrect: null,
      isGradable: false,
      explanation: null,
    });
    expect(snapshot.stats).toEqual({ total: 1, answered: 0, gradable: 0, correct: 0 });
  });

  it("normalizes malformed stored snapshots defensively", () => {
    expect(normalizeSharedActivitySnapshot(null)).toBeNull();
    expect(normalizeSharedActivitySnapshot("nope")).toBeNull();
    expect(normalizeSharedActivitySnapshot({ title: "No questions" })).toBeNull();

    const repaired = normalizeSharedActivitySnapshot({
      title: "  ",
      examProgramId: "weird",
      questions: [
        null,
        "bad",
        {},
        {
          id: "q1",
          subject: "chemistry",
          year: 2023,
          prompt: "Balance the equation",
          options: [{ label: "A", text: "One" }],
        },
      ],
      aiChats: { q1: [{ role: "user", content: "  Explain  ", attachment: { base64: "x" } }] },
    });

    expect(repaired).not.toBeNull();
    expect(repaired!.examProgramId).toBe("jupeb");
    expect(repaired!.title).toBe("Shared year activity");
    expect(repaired!.owner).toEqual({ id: "", displayName: null, avatarUrl: null });
    expect(repaired!.questions).toHaveLength(1);
    expect(repaired!.questions[0]).toMatchObject({
      id: "q1",
      number: 1,
      prompt: "Balance the equation",
      options: [{ label: "A", text: "One" }],
    });
    expect(repaired!.stats).toEqual({ total: 1, answered: 0, gradable: 0, correct: 0 });
    expect(repaired!.aiChats).toEqual({ q1: [{ role: "user", content: "Explain" }] });
    expect(JSON.stringify(repaired)).not.toContain("base64");
  });

  it("keeps every AI message and never copies attachment payloads", () => {
    const longThread = Array.from({ length: 95 }, (_, index) => ({
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `message ${index}`,
      attachment: { base64: "secret", mimeType: "image/png", name: "x.png" },
    }));
    const snapshot = buildJupebActivitySnapshot({
      questions: [objectiveQuestion],
      subject: "physics",
      subjectLabel: "Physics",
      year: 2024,
      category: "objective",
      answers: {},
      aiChats: { "jupeb-q1": longThread },
      owner: { id: "owner-1", displayName: "Ada", avatarUrl: null },
      title: "Physics 2024",
    });

    expect(snapshot.aiChats["jupeb-q1"]).toHaveLength(95);
    expect(snapshot.aiChats["jupeb-q1"][0]).toEqual({ role: "user", content: "message 0" });
    expect(snapshot.aiChats["jupeb-q1"][94]).toEqual({ role: "user", content: "message 94" });
    expect(JSON.stringify(snapshot)).not.toContain("secret");
  });
});

describe("shared activity owner and links", () => {
  it("reads owner presentation from auth metadata with safe fallbacks", () => {
    expect(
      ownerFromUser({
        id: "u1",
        email: "ada@example.com",
        user_metadata: { full_name: "Ada Obi", avatar_url: "https://example.com/a.png" },
      }),
    ).toEqual({ id: "u1", displayName: "Ada Obi", avatarUrl: "https://example.com/a.png" });
    expect(ownerFromUser({ id: "u2", email: "tunde@example.com" })).toEqual({
      id: "u2",
      displayName: "tunde",
      avatarUrl: null,
    });
    expect(ownerFromUser(null)).toEqual({
      id: "anonymous",
      displayName: "Rutex learner",
      avatarUrl: null,
    });
  });

  it("normalizes only 64-hex tokens and builds stable paths and URLs", () => {
    expect(normalizeSharedActivityToken(`  ${TOKEN.toUpperCase()} `)).toBe(TOKEN);
    expect(normalizeSharedActivityToken("abc")).toBeNull();
    expect(normalizeSharedActivityToken(null)).toBeNull();
    expect(buildSharedActivityPath(TOKEN)).toBe(`/shared-activity/${TOKEN}`);
    expect(buildSharedActivityPath("bad")).toBe("/shared-activity");
    expect(buildSharedActivityAppUrl(TOKEN)).toBe(
      `com.rutex.jupebmaster://shared-activity/${TOKEN}`,
    );
    expect(
      buildSharedActivityAppUrl(TOKEN, "com.example.app", {
        conversationId: "conv-1",
        groupInviteToken: "invite-1",
      }),
    ).toBe(
      `com.example.app://shared-activity/${TOKEN}?conversation=conv-1&group_invite=invite-1`,
    );
    expect(buildSharedActivityAppUrl("bad")).toBe("");

    const url = buildSharedActivityUrl(TOKEN, {
      origin: "https://rutex.example/",
      conversationId: "conv-1",
      groupInviteToken: "invite-1",
    });
    expect(url).toBe(
      `https://rutex.example/shared-activity/${TOKEN}?conversation=conv-1&group_invite=invite-1`,
    );
  });

  it("uses the public production host for external links on native apps", () => {
    const nativeSpy = vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    try {
      expect(resolveSharedActivityOrigin()).toBe("https://rutexjupebmaster.vercel.app");
      expect(buildSharedActivityUrl(TOKEN)).toBe(
        `https://rutexjupebmaster.vercel.app/shared-activity/${TOKEN}`,
      );
    } finally {
      nativeSpy.mockRestore();
    }
  });
});
