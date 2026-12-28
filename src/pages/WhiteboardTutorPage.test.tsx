import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { configure as configureTestingLibrary } from "@testing-library/react";
import { PDFDocument, StandardFonts } from "pdf-lib";

// The whiteboard streams, draws and speaks; give async queries and each test
// real headroom so a loaded CI machine is not mistaken for a broken lesson.
configureTestingLibrary({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });
import { encodeSharePayload } from "@/lib/lesson-share";
import { createSession } from "@/lib/whiteboard-tutor";

const mocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
  navigate: vi.fn(),
  toast: vi.fn(),
  useAuth: vi.fn(),
  extractMaterial: vi.fn(),
  loadVerifiedWhiteboardQuestions: vi.fn(),
}));

vi.mock("@/lib/whiteboard-past-questions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/whiteboard-past-questions")>();
  return {
    ...actual,
    loadVerifiedWhiteboardQuestions: mocks.loadVerifiedWhiteboardQuestions,
  };
});

vi.mock("@/lib/ai-service", () => ({
  streamChat: mocks.streamChat,
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: mocks.useAuth,
}));

vi.mock("@/contexts/ExamProgramContext", () => ({
  useExamProgram: () => ({
    programId: "jupeb",
    isJambWorkspace: false,
    program: { id: "jupeb", label: "JUPEB" },
  }),
}));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mocks.navigate,
}));

vi.mock("sonner", () => ({
  toast: Object.assign(mocks.toast, {
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("@/lib/lesson-materials", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lesson-materials")>();
  return { ...actual, extractMaterial: mocks.extractMaterial };
});

import WhiteboardTutorPage from "./WhiteboardTutorPage";

const BOARD_REPLY =
  '<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"The idea","body":"Horizontal and vertical motion are independent."},{"kind":"equation","label":"Formula","body":"Vertical displacement","latex":"y = ut + \\\\frac{1}{2}at^2"},{"kind":"answer","label":"Answer","body":"Time of flight is 2.0 s."}]}</board>' +
  "<lesson>Start with the vertical motion because gravity only acts downwards.</lesson>";

const LIVE_REPLY =
  '<plan>{"title":"Projectiles","steps":["Split the motion","Resolve the vertical part","Finish the check"]}</plan>' +
  '<board>{"title":"Live projectiles","steps":[{"kind":"concept","label":"The idea","body":"Horizontal and vertical motion are independent."},{"kind":"step","label":"Step 1","body":"Resolve the vertical motion first."},{"kind":"answer","label":"Answer","body":"Time of flight is 2.0 s."}],"questions":[{"afterStep":2,"prompt":"Which velocity stays constant?","options":["Vertical","Horizontal","Both","Neither"],"correctIndex":1,"explanation":"Gravity only changes the vertical velocity."}]}</board>' +
  "<lesson>Gravity only acts downwards, so the horizontal velocity is steady.</lesson>";

function emitReply(parts: string[] = [BOARD_REPLY]) {
  mocks.streamChat.mockImplementationOnce(
    async (_system: string, _messages: unknown, callbacks: { onDelta: (text: string) => void; onDone: () => void }) => {
      for (const part of parts) callbacks.onDelta(part);
      callbacks.onDone();
    },
  );
}

async function makePdfFile(name = "worksheet.pdf"): Promise<File> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage();
  page.drawText("Projectile motion worksheet", { x: 40, y: 720, size: 12, font });
  const bytes = await pdf.save();
  return new File([bytes as BlobPart], name, { type: "application/pdf" });
}

async function openBoardTools() {
  const expand = screen.queryByRole("button", { name: "Expand board tools" });
  if (expand) fireEvent.click(expand);
}

async function startSubjectLesson(label: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `${label} syllabus and past questions` }),
  );
  fireEvent.click(await screen.findByRole("button", { name: `Start ${label} lesson` }));
}

async function clickNextBoardPage() {
  await openBoardTools();
  fireEvent.click(await screen.findByRole("button", { name: "Next board page" }));
}

describe("WhiteboardTutorPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    window.history.replaceState(null, "", "/");
    mocks.useAuth.mockReturnValue({ user: { id: "wb-user" }, loading: false });
    mocks.toast.mockReturnValue(undefined);
    mocks.loadVerifiedWhiteboardQuestions.mockResolvedValue([]);
    mocks.extractMaterial.mockResolvedValue({
      text: "[Page 1]\nProjectile motion worksheet. The code word is ORBITAL-742.",
      pages: 1,
      charCount: 66,
      truncated: false,
    });
  });

  it("starts a lesson from the launcher and draws the parsed board", async () => {
    emitReply();
    render(<WhiteboardTutorPage />);

    expect(await screen.findByText("What should we work through?")).toBeInTheDocument();
    await startSubjectLesson("Physics");

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [systemPrompt] = mocks.streamChat.mock.calls[0];
    expect(systemPrompt).toContain("<board>");
    expect(systemPrompt).toContain("JUPEB");
    expect(systemPrompt).toContain("Opening diagnostic: this is a fresh notes lesson");

    expect(await screen.findByText("Horizontal and vertical motion are independent.")).toBeInTheDocument();
    expect((await screen.findAllByText("Projectiles")).length).toBeGreaterThan(0);

    // jsdom reports a zero-height board, so the adaptive paginator shows one
    // note per page and the remaining notes are reachable with the pager.
    await clickNextBoardPage();
    expect(await screen.findByText("Vertical displacement")).toBeInTheDocument();
    await clickNextBoardPage();
    expect(await screen.findByText("Time of flight is 2.0 s.")).toBeInTheDocument();

    // The lesson is spoken in the transcript; the board JSON never leaks into it.
    expect(await screen.findByText(/Start with the vertical motion/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('"steps"');
    expect(document.body.textContent).not.toContain("<board>");
  });

  it("opens a subject's syllabus and past questions, then teaches the selected focus", async () => {
    emitReply();
    emitReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Physics syllabus and past questions" }),
    );
    expect(mocks.streamChat).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Syllabus" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Past Questions" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Particle Kinetics" }));
    const years = screen.getByRole("group", { name: "Past-question years" });
    fireEvent.click(within(years).getByRole("button", { name: "2024" }));
    fireEvent.click(within(years).getByRole("button", { name: "2022" }));
    fireEvent.change(screen.getByLabelText("Prompt or instructions for Physics"), {
      target: { value: "Help me with projectiles only" },
    });
    expect(mocks.streamChat).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Start Physics lesson" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [systemPrompt, messages] = mocks.streamChat.mock.calls[0];
    expect(systemPrompt).toContain("--- STUDENT SUBJECT FOCUS ---");
    expect(systemPrompt).toContain('"Particle Kinetics"');
    expect(systemPrompt).toContain("2024, 2022");
    const firstUser = (messages as Array<{ role: string; content: string }>).at(-1);
    expect(firstUser?.content).toContain("Help me with projectiles only");
    expect(firstUser?.content).toContain("Particle Kinetics");
    expect(firstUser?.content).toContain("2024, 2022");

    expect(await screen.findByText("Horizontal and vertical motion are independent.")).toBeInTheDocument();
    const input = screen.getByLabelText("Ask the whiteboard tutor");
    fireEvent.change(input, { target: { value: "Give me a harder past-style question" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [followPrompt] = mocks.streamChat.mock.calls[1];
    expect(followPrompt).toContain("--- STUDENT SUBJECT FOCUS ---");
    expect(followPrompt).toContain('"Particle Kinetics"');
    expect(followPrompt).toContain("2024, 2022");
    expect(followPrompt).toContain(
      'CURRENT focus item (1 of 3): Syllabus topic "Particle Kinetics"',
    );
    expect(followPrompt).not.toContain("CURRENT focus item (2 of 3)");

    await waitFor(() => {
      const raw = localStorage.getItem("u:wb-user:whiteboard-tutor-sessions-v1:jupeb");
      expect(raw).toContain('"syllabusTopics":["Particle Kinetics"]');
      expect(raw).toContain('"pastQuestionYears":[2024,2022]');
      expect(raw).toContain('"focusCompleted":1');
    });
  });

  it("advances selected focus one item at a time with Keep teaching and persists progress", async () => {
    emitReply();
    emitReply();
    emitReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Physics syllabus and past questions" }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Particle Kinetics" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Thermodynamics" }));
    const years = screen.getByRole("group", { name: "Past-question years" });
    fireEvent.click(within(years).getByRole("button", { name: "2024" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Physics lesson" }));

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [firstSystem, firstMessages] = mocks.streamChat.mock.calls[0];
    expect(firstSystem).toContain(
      'CURRENT focus item (1 of 3): Syllabus topic "Particle Kinetics"',
    );
    expect(firstSystem).toMatch(/Do not cover DONE or UPCOMING items yet/i);
    expect((firstMessages as Array<{ content: string }>).at(-1)?.content).toContain(
      '1) syllabus topic "Particle Kinetics"; 2) syllabus topic "Thermodynamics"; 3) 2024 exam-style practice',
    );
    expect(await screen.findByText("Focus 1 of 3: Particle Kinetics")).toBeInTheDocument();
    await waitFor(() => {
      const raw = localStorage.getItem("u:wb-user:whiteboard-tutor-sessions-v1:jupeb");
      expect(raw).toContain('"focusCompleted":1');
    });

    fireEvent.click(await screen.findByRole("button", { name: "Keep teaching" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [secondSystem, secondMessages] = mocks.streamChat.mock.calls[1];
    expect(secondSystem).toContain('CURRENT focus item (2 of 3): Syllabus topic "Thermodynamics"');
    expect(secondSystem).toMatch(/\[DONE\].*"Particle Kinetics"/);
    expect(secondSystem).toMatch(/\[UPCOMING\].*2024/);
    const secondUser = (secondMessages as Array<{ content: string }>).at(-1)?.content;
    expect(secondUser).toContain('Continue with the next selected syllabus topic ONLY: "Thermodynamics"');
    expect(secondUser).not.toContain("Particle Kinetics");
    expect(await screen.findByText("Focus 2 of 3: Thermodynamics")).toBeInTheDocument();
    await waitFor(() => {
      const raw = localStorage.getItem("u:wb-user:whiteboard-tutor-sessions-v1:jupeb");
      expect(raw).toContain('"focusCompleted":2');
    });

    fireEvent.click(await screen.findByRole("button", { name: "Keep teaching" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(3));
    const [thirdSystem, thirdMessages] = mocks.streamChat.mock.calls[2];
    expect(thirdSystem).toContain("CURRENT focus item (3 of 3): Past-question year 2024");
    expect(thirdSystem).toMatch(/ONE original exam-style question matched to 2024's style/i);
    const thirdUser = (thirdMessages as Array<{ content: string }>).at(-1)?.content;
    expect(thirdUser).toContain(
      "Continue with the next selected past-question year ONLY: 2024 as original exam-style practice",
    );
    expect(thirdUser).toMatch(/never claim it is an actual 2024 paper/i);
    expect(
      await screen.findByText("Selected focus complete (3 of 3)"),
    ).toBeInTheDocument();
    await waitFor(() => {
      const raw = localStorage.getItem("u:wb-user:whiteboard-tutor-sessions-v1:jupeb");
      expect(raw).toContain('"focusCompleted":3');
    });

    emitReply();
    fireEvent.click(await screen.findByRole("button", { name: "Keep teaching" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(4));
    const [fourthSystem, fourthMessages] = mocks.streamChat.mock.calls[3];
    expect(fourthSystem).toMatch(/Focus (?:progress )?complete/);
    expect(fourthSystem).not.toContain("[CURRENT]");
    expect((fourthMessages as Array<{ content: string }>).at(-1)?.content).toContain(
      "All selected focus items have been taught; do not repeat them.",
    );
    await waitFor(() => {
      const raw = localStorage.getItem("u:wb-user:whiteboard-tutor-sessions-v1:jupeb");
      expect(raw).toContain('"focusCompleted":3');
    });
  });

  it("ignores duplicate Start clicks while verified questions load, then teaches that exact question", async () => {
    let resolveLoad!: (value: Array<{
      id: string;
      program: "jupeb";
      subject: string;
      year: number;
      category: "objective";
      order: number;
      question: string;
      options: Array<{ label: string; text: string }>;
      answer: string;
      answerKind: "bank-key";
    }>) => void;
    const pending = new Promise<Parameters<typeof resolveLoad>[0]>((resolve) => {
      resolveLoad = resolve;
    });
    mocks.loadVerifiedWhiteboardQuestions.mockReturnValueOnce(pending);
    emitReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Physics syllabus and past questions" }),
    );
    const years = screen.getByRole("group", { name: "Past-question years" });
    fireEvent.click(within(years).getByRole("button", { name: "2024" }));
    const start = screen.getByRole("button", { name: "Start Physics lesson" });
    fireEvent.click(start);
    fireEvent.click(start);

    await waitFor(() =>
      expect(mocks.loadVerifiedWhiteboardQuestions).toHaveBeenCalledTimes(1),
    );
    expect(mocks.loadVerifiedWhiteboardQuestions.mock.calls[0][0]).toMatchObject({
      program: "jupeb",
      subject: "Physics",
      years: [2024],
    });
    expect(mocks.streamChat).not.toHaveBeenCalled();

    const verifiedQuestion = {
      id: "verified-2024-1",
      program: "jupeb" as const,
      subject: "Physics",
      year: 2024,
      category: "objective" as const,
      order: 1,
      question:
        "A ball is projected horizontally from a cliff. Which statement describes its motion?",
      options: [
        { label: "A", text: "Vertical speed stays constant" },
        { label: "B", text: "Vertical speed increases while horizontal speed stays constant" },
      ],
      answer: "B",
      answerKind: "bank-key" as const,
    };
    await act(async () => {
      resolveLoad([verifiedQuestion]);
      await pending;
    });

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [systemPrompt, messages] = mocks.streamChat.mock.calls[0];
    expect(systemPrompt).toContain("Verified 2024 past question 1 of 1");
    expect(systemPrompt).toContain("A ball is projected horizontally from a cliff.");
    expect(systemPrompt).toContain("Rutex question-bank key: B");
    const firstUser = (messages as Array<{ role: string; content: string }>).at(-1);
    expect(firstUser?.content).toContain("Verified question-bank records loaded in order");
    expect(firstUser?.content).toContain(
      "2024 verified question 1 — A ball is projected horizontally from a cliff.",
    );
    expect(firstUser?.content).not.toContain("2024 exam-style practice");

    await waitFor(() => {
      const raw = localStorage.getItem("u:wb-user:whiteboard-tutor-sessions-v1:jupeb");
      expect(raw).toContain('"pastQuestionQueue":[{"id":"verified-2024-1"');
    });
  });

  it("aborts a pending verified-question load when the page unmounts", async () => {
    mocks.loadVerifiedWhiteboardQuestions.mockReturnValueOnce(
      new Promise<never>(() => {}),
    );
    const { unmount } = render(<WhiteboardTutorPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Physics syllabus and past questions" }),
    );
    const years = screen.getByRole("group", { name: "Past-question years" });
    fireEvent.click(within(years).getByRole("button", { name: "2024" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Physics lesson" }));

    await waitFor(() =>
      expect(mocks.loadVerifiedWhiteboardQuestions).toHaveBeenCalledTimes(1),
    );
    const signal = mocks.loadVerifiedWhiteboardQuestions.mock.calls[0][0]
      .signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it("keeps selected focus when a launcher ask or starter sends the first turn", async () => {
    emitReply();
    emitReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Physics syllabus and past questions" }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Thermodynamics" }));
    const years = screen.getByRole("group", { name: "Past-question years" });
    fireEvent.click(within(years).getByRole("button", { name: "2024" }));

    const input = screen.getByLabelText("Ask the whiteboard tutor a question");
    fireEvent.change(input, { target: { value: "Focus on heat engines" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the tutor" }));

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [firstSystem, firstMessages] = mocks.streamChat.mock.calls[0];
    expect(firstSystem).toContain(
      'CURRENT focus item (1 of 2): Syllabus topic "Thermodynamics"',
    );
    const firstUser = (firstMessages as Array<{ content: string }>).at(-1)?.content;
    expect(firstUser).toContain("Focus on heat engines");
    expect(firstUser).toContain('1) syllabus topic "Thermodynamics"');
    expect(firstUser).toContain("2) 2024 exam-style practice");

    await screen.findByText("Horizontal and vertical motion are independent.");
    fireEvent.click(screen.getByRole("button", { name: "New lesson" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Physics syllabus and past questions" }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Particle Kinetics" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Why does a projectile follow a curved path?" }),
    );

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [starterSystem, starterMessages] = mocks.streamChat.mock.calls[1];
    expect(starterSystem).toContain(
      'CURRENT focus item (1 of 1): Syllabus topic "Particle Kinetics"',
    );
    const starterUser = (starterMessages as Array<{ content: string }>).at(-1)?.content;
    expect(starterUser).toContain("Why does a projectile follow a curved path?");
    expect(starterUser).toContain('1) syllabus topic "Particle Kinetics"');
  });

  it("retries Keep teaching as the same next focus item without skipping it", async () => {
    emitReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Physics syllabus and past questions" }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Particle Kinetics" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Thermodynamics" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Physics lesson" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Focus 1 of 2: Particle Kinetics")).toBeInTheDocument();

    mocks.streamChat.mockImplementationOnce(
      async (_system: string, _messages: unknown, callbacks: { onError: (message: string) => void }) => {
        callbacks.onError("The connection dropped. Check your internet and try again.");
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Keep teaching" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText("The connection dropped. Check your internet and try again."),
    ).toBeInTheDocument();

    emitReply();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(3));
    const [retrySystem, retryMessages] = mocks.streamChat.mock.calls[2];
    expect(retrySystem).toContain('CURRENT focus item (2 of 2): Syllabus topic "Thermodynamics"');
    const retryUser = (retryMessages as Array<{ content: string }>).at(-1)?.content;
    expect(retryUser).toContain('Continue with the next selected syllabus topic ONLY: "Thermodynamics"');
    expect(await screen.findByText("Selected focus complete (2 of 2)")).toBeInTheDocument();
    await waitFor(() => {
      const raw = localStorage.getItem("u:wb-user:whiteboard-tutor-sessions-v1:jupeb");
      expect(raw).toContain('"focusCompleted":2');
    });
  });

  it("sends a follow-up from the composer and keeps the lesson", async () => {
    emitReply();
    emitReply();
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Maths");
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));

    // Close the transcript so the board is the full stage. A follow-up must
    // write onto the paper without forcing the transcript back open.
    fireEvent.click(await screen.findByRole("button", { name: "Collapse transcript" }));
    expect(screen.getByRole("button", { name: "Expand transcript" })).toBeInTheDocument();

    const input = screen.getByLabelText("Ask the whiteboard tutor");
    fireEvent.change(input, { target: { value: "Why is the time doubled?" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [, messages] = mocks.streamChat.mock.calls[1];
    const history = messages as Array<{ role: string; content: string }>;
    expect(history[history.length - 1]).toMatchObject({
      role: "user",
      content: "Why is the time doubled?",
    });
    expect((await screen.findAllByText("Projectiles")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Expand transcript" })).toBeInTheDocument();
  });

  it("switches the starter set with the subject and starts that starter", async () => {
    emitReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Chemistry" }));
    const starter = await screen.findByRole(
      "button",
      { name: "Why do atoms form chemical bonds?" },
      { timeout: 4000 },
    );
    fireEvent.click(starter);

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [systemPrompt] = mocks.streamChat.mock.calls[0];
    expect(systemPrompt).toContain("The current subject is Chemistry.");
    expect((await screen.findAllByText("Projectiles")).length).toBeGreaterThan(0);
  });

  it("sends a typed question from the entry with the chosen subject", async () => {
    emitReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Physics" }));
    const input = screen.getByLabelText("Ask the whiteboard tutor a question");
    fireEvent.change(input, { target: { value: "Why does a projectile curve?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the tutor" }));

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [systemPrompt, messages] = mocks.streamChat.mock.calls[0];
    expect(systemPrompt).toContain("The current subject is Physics.");
    const history = messages as Array<{ role: string; content: string }>;
    expect(history[history.length - 1]).toMatchObject({
      role: "user",
      content: "Why does a projectile curve?",
    });
  });

  it("sends a selected PDF to the tutor without needing typed text", async () => {
    const file = await makePdfFile();
    // Extraction finishes after the student already hits Send; the turn waits
    // for readable text so a text-only provider fallback can still use the PDF.
    mocks.extractMaterial.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                text: "[Page 1]\nProjectile motion worksheet. The code word is ORBITAL-742.",
                pages: 1,
                charCount: 66,
                truncated: false,
              }),
            25,
          ),
        ),
    );

    emitReply();
    render(<WhiteboardTutorPage />);
    await screen.findByText("What should we work through?");

    const input = document.querySelector<HTMLInputElement>('input[accept*=".pdf"]');
    expect(input).not.toBeNull();
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    const send = await screen.findByRole("button", { name: "Send to the tutor" });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [systemPrompt, messages] = mocks.streamChat.mock.calls[0];
    expect(String(systemPrompt)).toContain("ORBITAL-742");
    expect(String(systemPrompt)).toContain("[Source: worksheet.pdf, page 1]");
    const history = messages as Array<{
      role: string;
      content: string;
      attachments?: Array<{ base64: string; mimeType: string; name: string }>;
    }>;
    const last = history[history.length - 1];
    expect(last.role).toBe("user");
    expect(last.content).toBe(
      "Read the material I attached. Pick the most important examinable idea, put the key method and a worked example on the board, then teach it in simple steps.",
    );
    expect(last.attachments).toHaveLength(1);
    expect(last.attachments?.[0]).toMatchObject({
      mimeType: "application/pdf",
      name: "worksheet.pdf",
    });
    expect(last.attachments?.[0].base64.length).toBeGreaterThan(100);
    expect(mocks.extractMaterial).toHaveBeenCalledWith(
      expect.any(File),
      expect.any(Function),
      { pdfBytes: expect.any(Uint8Array) },
    );
    // The hydrated text is saved with the lesson, not only put in one prompt.
    await waitFor(
      () => expect(Object.values(localStorage).join(" ")).toContain("ORBITAL-742"),
      { timeout: 5_000 },
    );
  });

  it("asks the tutor about a PDF added from lesson materials", async () => {
    const file = await makePdfFile("materials-notes.pdf");
    emitReply();
    emitReply();
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Physics");
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));

    fireEvent.click(await screen.findByRole("button", { name: "Lesson materials" }));
    const drawer = await screen.findByRole("dialog", { name: "Lesson materials" });
    fireEvent.click(within(drawer).getByRole("tab", { name: /Sources/ }));
    const input = drawer.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    const ask = await within(drawer).findByRole("button", {
      name: "Ask your tutor about this file",
    });
    await waitFor(() => expect(ask).toBeEnabled());
    fireEvent.click(ask);

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [, messages] = mocks.streamChat.mock.calls[1];
    const history = messages as Array<{
      role: string;
      content: string;
      attachments?: Array<{ base64: string; mimeType: string; name: string }>;
    }>;
    const last = history[history.length - 1];
    expect(last.content).toContain('materials-notes.pdf');
    expect(last.attachments).toHaveLength(1);
    expect(last.attachments?.[0]).toMatchObject({
      mimeType: "application/pdf",
      name: "materials-notes.pdf",
    });
  });

  it("resumes a saved lesson from the entry", async () => {
    localStorage.setItem(
      "u:wb-user:whiteboard-tutor-sessions-v1:jupeb",
      JSON.stringify([
        {
          id: "wb-saved",
          title: "Redox reactions",
          subject: "Chemistry",
          examProgram: "jupeb",
          createdAt: Date.now() - 60_000,
          updatedAt: Date.now() - 30_000,
          messages: [
            {
              id: "m-saved",
              role: "assistant",
              content: "Let us look at electron transfer.",
              createdAt: Date.now() - 30_000,
            },
          ],
          board: {
            title: "Redox reactions",
            steps: [{ kind: "concept", label: "The idea", body: "Electrons move between species." }],
          },
          ink: {},
        },
      ]),
    );
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /^Resume Redox reactions/ }));

    expect(await screen.findByText("Electrons move between species.")).toBeInTheDocument();
    expect(await screen.findByText("Let us look at electron transfer.")).toBeInTheDocument();
    expect(mocks.streamChat).not.toHaveBeenCalled();
  });

  it("shows one calm error with a retry when the stream fails", async () => {
    mocks.streamChat.mockImplementationOnce(
      async (_system: string, _messages: unknown, callbacks: { onError: (message: string) => void }) => {
        callbacks.onError("The connection dropped. Check your internet and try again.");
      },
    );
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Chemistry");

    expect(
      await screen.findByText("The connection dropped. Check your internet and try again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    emitReply();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    expect((await screen.findAllByText("Projectiles")).length).toBeGreaterThan(0);
  });

  it("persists the lesson for the signed-in user", async () => {
    emitReply();
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Biology");

    await waitFor(
      () => {
        const raw = localStorage.getItem("u:wb-user:whiteboard-tutor-sessions-v1:jupeb");
        expect(raw).toBeTruthy();
        expect(raw).toContain("Projectiles");
      },
      { timeout: 3000 },
    );
  });

  it("shows the tutor's real plan before opening the board", async () => {
    let release: () => void = () => {};
    mocks.streamChat.mockImplementationOnce(
      async (
        _system: string,
        _messages: unknown,
        callbacks: { onDelta: (text: string) => void; onDone: () => void },
      ) => {
        callbacks.onDelta(
          '<plan>{"title":"Projectiles","steps":["Split the motion","Use the vertical equation"]}</plan>',
        );
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        callbacks.onDelta(BOARD_REPLY);
        callbacks.onDone();
      },
    );
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Physics");

    expect(await screen.findByText("Split the motion")).toBeInTheDocument();
    expect(screen.getByText("Before we start writing")).toBeInTheDocument();
    expect(screen.getByText("Use the vertical equation")).toBeInTheDocument();
    expect(screen.queryByText("Horizontal and vertical motion are independent.")).toBeNull();

    release();
    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();
  });

  it("draws each board step while the reply is still streaming", async () => {
    let release: () => void = () => {};
    mocks.streamChat.mockImplementationOnce(
      async (
        _system: string,
        _messages: unknown,
        callbacks: { onDelta: (text: string) => void; onDone: () => void },
      ) => {
        callbacks.onDelta(
          '<plan>{"title":"Projectiles","steps":["Split the motion","Resolve the vertical part"]}</plan>' +
            '<board>{"title":"Projectiles","steps":[{"kind":"concept","label":"The idea","body":"Horizontal and vertical motion are independent."},{"kind":"step","label":"Work","body":"',
        );
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        callbacks.onDelta(
          'Resolve the vertical part first."},{"kind":"answer","label":"Answer","body":"Time of flight is 2.0 s."}]}</board>' +
            "<lesson>Gravity only acts downwards.</lesson>",
        );
        callbacks.onDone();
      },
    );
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Physics");

    // The first finished step lands on the paper before the stream closes, and
    // the planning screen hands over as soon as the board starts filling.
    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Before we start writing")).toBeNull();
    expect(screen.queryByText("Resolve the vertical part first.")).toBeNull();

    release();
    expect(await screen.findByText(/Gravity only acts downwards/)).toBeInTheDocument();
    await clickNextBoardPage();
    expect(await screen.findByText("Resolve the vertical part first.")).toBeInTheDocument();
  });

  it("writes a live lesson and pauses at its checkpoint", async () => {
    emitReply([LIVE_REPLY]);
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    await startSubjectLesson("Physics");

    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();

    const question = await screen.findByText(
      "Which velocity stays constant?",
      undefined,
      { timeout: 8000 },
    );
    expect(question).toBeInTheDocument();

    // The checkpoint docks into the board flow instead of floating over the
    // note, and the splitter stays above both panels so it is always grabbable.
    const checkpointDock = document.querySelector("[data-board-checkpoint]");
    expect(checkpointDock).toBeInTheDocument();
    expect(checkpointDock?.className).not.toMatch(/\babsolute\b/);

    // The old guide rail and narration bar are gone, but the narration speed
    // control now lives in the tutor transcript header.
    expect(document.querySelector("[data-board-guide]")).toBeNull();
    expect(document.querySelector("[data-board-narration]")).toBeNull();
    const transcriptPanel = screen.getByRole("region", { name: "Tutor transcript" });
    const speedButton = within(transcriptPanel).getByRole("button", {
      name: "Change narration speed, currently 1 times",
    });
    fireEvent.click(speedButton);
    expect(
      within(transcriptPanel).getByRole("button", {
        name: "Change narration speed, currently 1.25 times",
      }),
    ).toBeInTheDocument();

    // The board and the transcript share the page through a draggable split.
    const split = screen.getByRole("separator", {
      name: "Drag to resize the board and the transcript",
    });
    expect(split).toHaveAttribute("aria-valuenow", "62");
    expect(split.className).toContain("z-30");
    expect(split.className).not.toContain("-my-1");
    fireEvent.keyDown(split, { key: "ArrowDown" });
    expect(split).toHaveAttribute("aria-valuenow", "57");
    fireEvent.doubleClick(split);
    expect(split).toHaveAttribute("aria-valuenow", "62");

    // The dock pauses the whole lesson (voice, chalk and pacing) and continues it.
    fireEvent.click(screen.getByRole("button", { name: "Pause the lesson" }));
    const resume = await screen.findByRole("button", { name: "Continue the lesson" });
    fireEvent.click(resume);
    await screen.findByRole("button", { name: "Pause the lesson" });

    fireEvent.click(screen.getByRole("button", { name: /Horizontal/ }));
    expect(await screen.findByText(/Gravity only changes the vertical velocity/)).toBeInTheDocument();

    // The checkpoint result becomes durable learner memory for the next lesson
    // (and the recap can point at the weak skill).
    await waitFor(() => {
      const raw = localStorage.getItem("u:wb-user:whiteboard-learner-memory-v1:jupeb");
      expect(raw).toBeTruthy();
      const stored = JSON.parse(raw as string) as {
        skills: Record<string, { label: string; correct: number; incorrect: number }>;
        recent: Array<{ title: string }>;
      };
      expect(Object.values(stored.skills)).toContainEqual(
        expect.objectContaining({ label: "Live projectiles", correct: 1, incorrect: 0 }),
      );
      expect(stored.recent[0].title).toBe("Live projectiles");
    });

    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(
      await screen.findByText("Time of flight is 2.0 s.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
  }, 20_000);

  it("keeps the board and its state when a follow-up returns keep", async () => {
    emitReply();
    emitReply([
      '<board>{"keep":true}</board><lesson>Gravity only pulls downwards, so the horizontal velocity never changes.</lesson>',
    ]);
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Physics");
    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();

    const input = screen.getByLabelText("Ask the whiteboard tutor");
    fireEvent.change(input, {
      target: { value: "Why does gravity not change the horizontal velocity?" },
    });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [systemPrompt] = mocks.streamChat.mock.calls[1];
    expect(systemPrompt).toContain("--- LESSON STATE");
    expect(systemPrompt).toContain('Board on screen: "Projectiles"');
    expect(systemPrompt).toContain("FOLLOW-UP ON AN EXISTING BOARD");
    expect(systemPrompt).toContain('{"keep":true}');

    expect(await screen.findByText(/Gravity only pulls downwards/)).toBeInTheDocument();
    // The paper is untouched: same lesson, same page.
    expect(
      screen.getByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();
    expect((await screen.findAllByText("Projectiles")).length).toBeGreaterThan(0);
  });

  it("appends a correction step to the existing board on a follow-up", async () => {
    emitReply();
    emitReply([
      '<board>{"append":true,"steps":[{"kind":"tip","label":"Exam trap","body":"Never mix horizontal and vertical time."}]}</board>' +
        "<lesson>One trap to remember for the exam.</lesson>",
    ]);
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Physics");
    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();

    const input = screen.getByLabelText("Ask the whiteboard tutor");
    fireEvent.change(input, { target: { value: "Add the exam trap" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [systemPrompt] = mocks.streamChat.mock.calls[1];
    expect(systemPrompt).toContain("FOLLOW-UP ON AN EXISTING BOARD");
    expect(systemPrompt).toContain('"append":true');
    expect(await screen.findByText(/One trap to remember/)).toBeInTheDocument();

    // The append patched the board instead of replacing it: the original
    // steps are still there and the new step lands after them.
    expect(
      screen.getByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();
    await clickNextBoardPage();
    expect(await screen.findByText("Vertical displacement")).toBeInTheDocument();
    await clickNextBoardPage();
    expect(await screen.findByText("Time of flight is 2.0 s.")).toBeInTheDocument();
    await clickNextBoardPage();
    expect(
      await screen.findByText("Never mix horizontal and vertical time."),
    ).toBeInTheDocument();
  });

  it("continues to the next idea when the student taps Keep teaching", async () => {
    emitReply();
    emitReply([
      '<board>{"title":"Energy in projectiles","steps":[{"kind":"concept","label":"The idea","body":"Mechanical energy is conserved when only gravity acts."},{"kind":"answer","label":"Answer","body":"Speed at the ground is 20 m/s."}]}</board>' +
        "<lesson>Now let us look at energy.</lesson>",
    ]);
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Physics");
    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();

    const keepTeaching = await screen.findByRole(
      "button",
      { name: "Keep teaching" },
      { timeout: 5000 },
    );
    fireEvent.click(keepTeaching);

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [systemPrompt, messages] = mocks.streamChat.mock.calls[1];
    expect(systemPrompt).toContain("CONTINUE LESSON");
    expect(systemPrompt).toContain('Board on screen: "Projectiles"');
    expect(systemPrompt).toContain("Steps already on the board (never repeat these):");
    const history = messages as Array<{ role: string; content: string }>;
    expect(history[history.length - 1].content).toMatch(/Keep teaching/);

    expect((await screen.findAllByText("Energy in projectiles")).length).toBeGreaterThan(0);
    expect(
      await screen.findByText("Mechanical energy is conserved when only gravity acts."),
    ).toBeInTheDocument();
  });

  it("lets the student ask why a checkpoint was wrong and appends the fix", async () => {
    emitReply([LIVE_REPLY]);
    emitReply([
      '<board>{"append":true,"steps":[{"kind":"tip","label":"Fix","body":"Only gravity changes vertical speed.","speak":"Gravity is vertical, so it never touches horizontal speed."}]}</board>' +
        "<lesson>You picked vertical, but gravity is vertical so it is the horizontal velocity that stays constant.</lesson>",
    ]);
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Live lesson/ }));
    await startSubjectLesson("Physics");

    const question = await screen.findByText(
      "Which velocity stays constant?",
      undefined,
      { timeout: 8000 },
    );
    expect(question).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Vertical/ }));
    const askWhy = await screen.findByRole("button", { name: "Ask why I got it wrong" });
    fireEvent.click(askWhy);

    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [systemPrompt, messages] = mocks.streamChat.mock.calls[1];
    expect(systemPrompt).toContain("CHECKPOINT HELP");
    expect(systemPrompt).toContain("checkpoint 1 (they answered it incorrectly)");
    expect(systemPrompt).toContain('"append":true');
    expect(systemPrompt).toContain('student chose "Vertical" (incorrect)');
    const history = messages as Array<{ role: string; content: string }>;
    expect(history[history.length - 1].content).toContain("I got this checkpoint wrong");
    expect(history[history.length - 1].content).toContain("Gravity only changes the vertical velocity");

    // The live transcript follows what the tutor actually says for the new step.
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll("[data-spoken-transcript]")).some((node) =>
          node.textContent?.includes(
            "Gravity is vertical, so it never touches horizontal speed.",
          ),
        ),
      ).toBe(true),
    );
    expect(screen.queryByText(/You picked vertical/)).not.toBeInTheDocument();
    expect(
      await screen.findByText("Only gravity changes vertical speed.", undefined, { timeout: 8000 }),
    ).toBeInTheDocument();
  }, 25_000);

  it("applies confidence, prior knowledge and diagnostic controls to a fresh lesson", async () => {
    emitReply();
    render(<WhiteboardTutorPage />);

    expect(await screen.findByText("What should we work through?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Live lesson/ }));
    fireEvent.click(screen.getByRole("button", { name: "A bit shaky" }));
    fireEvent.change(screen.getByLabelText("Prior knowledge for this lesson"), {
      target: { value: "  I know F = ma  " },
    });
    const diagnostic = screen.getByRole("button", { name: /Opening diagnostic check/ });
    expect(diagnostic).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(diagnostic);
    expect(diagnostic).toHaveAttribute("aria-pressed", "false");

    await startSubjectLesson("Physics");
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [systemPrompt] = mocks.streamChat.mock.calls[0];
    expect(systemPrompt).toContain("Confidence: the student feels shaky");
    expect(systemPrompt).toContain(
      "Prior knowledge (student's words, unverified): \"I know F = ma\"",
    );
    expect(systemPrompt).toContain("Opening diagnostic skipped at the student's request");
    expect(systemPrompt).not.toContain("Opening diagnostic: this is a fresh live lesson");
    expect(systemPrompt).not.toContain("put the FIRST checkpoint after step 2");
  });

  it("keeps lesson settings changes for the next fresh lesson", async () => {
    emitReply();
    emitReply();
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Physics");
    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();

    await openBoardTools();
    fireEvent.click(screen.getByRole("button", { name: "Lesson settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Lesson settings" });
    fireEvent.click(within(dialog).getByRole("button", { name: "A bit shaky" }));
    fireEvent.change(within(dialog).getByLabelText("Prior knowledge for this lesson"), {
      target: { value: "I know units but not errors" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Opening diagnostic check/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "New lesson" }));
    expect(await screen.findByText("What should we work through?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A bit shaky" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Prior knowledge for this lesson")).toHaveValue(
      "I know units but not errors",
    );
    expect(screen.getByRole("button", { name: /Opening diagnostic check/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await startSubjectLesson("Physics");
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(2));
    const [systemPrompt] = mocks.streamChat.mock.calls[1];
    expect(systemPrompt).toContain("Confidence: the student feels shaky");
    expect(systemPrompt).toContain(
      "Prior knowledge (student's words, unverified): \"I know units but not errors\"",
    );
    expect(systemPrompt).toContain("Opening diagnostic skipped at the student's request");
  });

  it("recovers an interrupted saved lesson and retries its lost prompt", async () => {
    const now = Date.now();
    const saved = {
      ...createSession({
        title: "Momentum",
        subject: "Physics",
        examProgram: "jupeb",
        mode: "notes",
        now: now - 5000,
      }),
      id: "wb-interrupted",
      updatedAt: now - 1000,
      messages: [
        {
          id: "u-lost",
          role: "user" as const,
          content: "Explain impulse and momentum",
          createdAt: now - 2000,
        },
        {
          id: "a-lost",
          role: "assistant" as const,
          content: "",
          createdAt: now - 2000,
        },
      ],
    };
    localStorage.setItem(
      "u:wb-user:whiteboard-tutor-sessions-v1:jupeb",
      JSON.stringify([saved]),
    );
    emitReply();
    render(<WhiteboardTutorPage />);

    fireEvent.click(await screen.findByRole("button", { name: /^Resume Momentum/ }));
    expect(
      await screen.findByText(
        "The previous reply was interrupted before it finished. Tap Retry and I'll try that turn again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Explain impulse and momentum")).toBeInTheDocument();
    expect(screen.queryByText("Projectiles")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
    const [, messages] = mocks.streamChat.mock.calls[0];
    const history = messages as Array<{ role: string; content: string }>;
    expect(history[history.length - 1]).toMatchObject({
      role: "user",
      content: "Explain impulse and momentum",
    });
    expect((await screen.findAllByText("Projectiles")).length).toBeGreaterThan(0);
  });

  it("opens a mastery continuation link from the lesson recap", async () => {
    emitReply();
    render(<WhiteboardTutorPage />);

    await startSubjectLesson("Physics");
    expect(
      await screen.findByText("Horizontal and vertical motion are independent."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "End lesson" }));
    const dialog = await screen.findByRole("dialog", { name: "Lesson wrapped" });
    expect(
      within(dialog).getByRole("button", { name: /Practise past questions/ }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: /Track syllabus progress/ }),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Practise past questions/ }));
    expect(mocks.navigate).toHaveBeenCalledWith("/past-questions");
  });

  it("opens a shared lesson as a read-only copy", async () => {
    const baseShared = createSession({
      title: "Shared redox",
      subject: "Chemistry",
      examProgram: "jupeb",
      now: 1,
    });
    const shared = {
      ...baseShared,
      settings: {
        ...baseShared.settings,
        syllabusTopics: ["Redox reactions"],
        pastQuestionYears: [2024],
        focusCompleted: 1,
      },
      board: {
        title: "Shared redox",
        steps: [
          { kind: "concept" as const, label: "The idea", body: "Electrons move between species." },
        ],
      },
      messages: [
        {
          id: "shared-message",
          role: "assistant" as const,
          content: "Let us look at electron transfer.",
          createdAt: 2,
        },
      ],
    };
    window.history.replaceState(null, "", `/#share=${encodeSharePayload(shared)}`);
    render(<WhiteboardTutorPage />);

    expect(await screen.findByText("Electrons move between species.")).toBeInTheDocument();
    expect(screen.getByText("Shared lesson · read only")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start my own" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Ask the whiteboard tutor")).toBeNull();
    expect(document.querySelector("[data-whiteboard-focus-progress]")).toBeNull();
  });
});
