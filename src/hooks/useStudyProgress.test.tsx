import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "test-user", email: "test@test.com" }, loading: false }),
}));

const NOW = new Date("2026-03-10T09:00:00Z").getTime();

describe("useStudyProgress review semantics", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("treats never-studied questions as new, not due for review", async () => {
    const { useStudyProgress } = await import("./useStudyProgress");
    const { renderHook, act } = await import("@testing-library/react");

    const { result } = renderHook(() => useStudyProgress());
    const questions = [{ id: "q1" }, { id: "q2" }];

    await act(async () => {
      result.current.updateProgress("q1", 5);
    });

    const due = result.current.getDueQuestions(questions);
    const fresh = result.current.getNewQuestions(questions);
    expect(due.map((q) => q.id)).toEqual([]);
    expect(fresh.map((q) => q.id)).toEqual(["q2"]);

    const stats = result.current.getStats(questions);
    expect(stats).toMatchObject({ total: 2, studied: 1, dueToday: 0, newCount: 1 });
  });

  it("marks a studied question due once its interval has passed", async () => {
    const { useStudyProgress } = await import("./useStudyProgress");
    const { renderHook, act } = await import("@testing-library/react");

    const { result } = renderHook(() => useStudyProgress());
    const questions = [{ id: "q1" }, { id: "q2" }];

    await act(async () => {
      result.current.updateProgress("q1", 5);
    });

    // The day after a correct answer, the question is due again.
    vi.setSystemTime(NOW + 2 * 86_400_000);

    const due = result.current.getDueQuestions(questions);
    expect(due.map((q) => q.id)).toEqual(["q1"]);
    expect(result.current.getStats(questions).dueToday).toBe(1);
  });

  it("reschedules a lapsed question for immediate review after a failed answer", async () => {
    const { useStudyProgress } = await import("./useStudyProgress");
    const { renderHook, act } = await import("@testing-library/react");

    const { result } = renderHook(() => useStudyProgress());

    await act(async () => {
      result.current.updateProgress("q1", 5);
    });
    await act(async () => {
      result.current.updateProgress("q1", 1);
    });

    const p = result.current.getQuestionProgress("q1");
    expect(p).toBeDefined();
    expect(p!.repetitions).toBe(0);
    expect(p!.interval).toBe(0);
    expect(p!.nextReview.getTime()).toBeLessThanOrEqual(Date.now());
    expect(result.current.getDueQuestions([{ id: "q1" }]).map((q) => q.id)).toEqual(["q1"]);
  });
});
