import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: mocks.onAuthStateChange,
    },
    rpc: mocks.rpc,
    from: mocks.from,
  },
}));

import { getJambQuestionYearSummaries, getJambSubjectSummaries } from "./jamb-question-service";

describe("JAMB bank summaries", () => {
  beforeEach(() => {
    mocks.getSession.mockReset();
    mocks.onAuthStateChange.mockReset();
    mocks.rpc.mockReset();
    mocks.from.mockReset();
    mocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "summary-test-user" } } },
      error: null,
    });
    mocks.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
  });

  it("uses the database aggregate so PostgREST's 1,000-row cap cannot truncate years", async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        { year: 2026, question_count: 161 },
        { year: 2025, question_count: 257 },
        { year: 1978, question_count: 76 },
      ],
      error: null,
    });

    const summary = await getJambQuestionYearSummaries("use_of_english");

    expect(mocks.rpc).toHaveBeenCalledWith("get_jamb_question_year_summaries", {
      p_subject: "use_of_english",
    });
    expect(summary.years).toEqual([1978, 2025, 2026]);
    expect(summary.counts).toEqual({ 2026: 161, 2025: 257, 1978: 76 });
  });

  it("keeps subject totals and all years together", async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          subject: "use_of_english",
          question_count: 4914,
          years: [2026, 2025, 1978],
        },
        {
          subject: "physics",
          question_count: 2624,
          years: [2026, 2025, 1978],
        },
      ],
      error: null,
    });

    const summaries = await getJambSubjectSummaries();
    const english = summaries.find((row) => row.subject === "use_of_english");
    const physics = summaries.find((row) => row.subject === "physics");

    expect(mocks.rpc).toHaveBeenCalledWith("get_jamb_subject_summaries");
    expect(english).toEqual({
      subject: "use_of_english",
      count: 4914,
      years: [1978, 2025, 2026],
    });
    expect(physics).toEqual({
      subject: "physics",
      count: 2624,
      years: [1978, 2025, 2026],
    });
  });
});
