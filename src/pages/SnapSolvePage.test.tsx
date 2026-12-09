import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import SnapSolvePage from "./SnapSolvePage";

const mocks = vi.hoisted(() => {
  const file = new File(["image"], "question.png", { type: "image/png" });
  const attachment = {
    file,
    base64: "abc123",
    mimeType: "image/png",
    name: "question.png",
    preview: "data:image/png;base64,abc123",
  };
  return {
    streamChat: vi.fn(),
    addAttachment: vi.fn(),
    clearAttachment: vi.fn(),
    attachment,
    currentAttachment: attachment as typeof attachment | null,
  };
});

vi.mock("@/contexts/ExamProgramContext", () => ({
  useExamProgram: () => ({ programId: "jupeb", isJambWorkspace: false }),
}));

vi.mock("@/hooks/useUserStorage", async () => {
  const React = await import("react");
  return {
    useUserStorage: (_key: string, initial: unknown) => {
      const [value, setValue] = React.useState(initial);
      return [value, setValue, { isReady: true, reset: () => setValue(initial) }];
    },
  };
});

vi.mock("@/hooks/useAttachment", () => ({
  useAttachment: () => ({
    attachment: mocks.currentAttachment,
    isProcessing: false,
    addAttachment: mocks.addAttachment,
    clearAttachment: mocks.clearAttachment,
  }),
}));

vi.mock("@/hooks/useImageCompression", () => ({
  useImageCompression: () => ({ compressImage: vi.fn() }),
}));

vi.mock("@/lib/ai-service", () => ({
  streamChat: mocks.streamChat,
}));

vi.mock("@/components/MathRenderer", () => ({
  MathRenderer: ({ content }: { content: string }) => content,
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <SnapSolvePage />
    </MemoryRouter>,
  );
}

describe("SnapSolvePage", () => {
  beforeEach(() => {
    mocks.streamChat.mockReset();
    mocks.addAttachment.mockReset();
    mocks.clearAttachment.mockReset();
    mocks.currentAttachment = mocks.attachment;
    window.scrollTo = vi.fn();
  });

  it("shows the capture flow, subject choices and honest photo guidance", () => {
    mocks.currentAttachment = null;
    renderPage();
    expect(screen.getByRole("heading", { name: "Snap & Solve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Take photo/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Choose photo/ })).toBeInTheDocument();
    expect(screen.getByText(/One question at a time/)).toBeInTheDocument();
    expect(screen.getByText(/Your photo is sent for analysis only when you tap Solve/)).toBeInTheDocument();

    const physics = screen.getByRole("button", { name: "Physics" });
    fireEvent.click(physics);
    expect(physics).toHaveAttribute("aria-pressed", "true");
  });

  it("streams a structured solution and saves it to history", async () => {
    mocks.streamChat.mockImplementation(async (_system, _messages, callbacks) => {
      callbacks.onDelta("**What the question asks** Find the speed.");
      callbacks.onDelta("\n\n**Final answer** $4\\text{ m/s}$");
      callbacks.onDone();
    });

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Solve my question" }));

    await waitFor(() => {
      expect(screen.getByText(/Kito's solution/)).toBeInTheDocument();
    });
    expect(screen.getAllByText(/What the question asks/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Saved/)).toBeInTheDocument();
    expect(screen.getByText("Recent solutions")).toBeInTheDocument();

    const [systemPrompt, messages] = mocks.streamChat.mock.calls[0];
    expect(systemPrompt).toContain("JUPEB");
    expect(systemPrompt).toContain("What the question asks");
    expect(messages[0].attachment).toMatchObject({
      base64: "abc123",
      mimeType: "image/png",
    });
  });

  it("answers follow-ups with the saved context", async () => {
    let call = 0;
    mocks.streamChat.mockImplementation(async (_system, _messages, callbacks) => {
      call += 1;
      callbacks.onDelta(call === 1 ? "First answer" : "Because the method balances both sides.");
      callbacks.onDone();
    });

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Solve my question" }));
    await waitFor(() => expect(screen.getAllByText("First answer").length).toBeGreaterThan(0));

    fireEvent.click(screen.getByRole("button", { name: "Why is that the right method?" }));
    await waitFor(() => {
      expect(screen.getAllByText(/Because the method balances both sides/).length).toBeGreaterThan(0);
    });
    expect(mocks.streamChat).toHaveBeenCalledTimes(2);
    const secondMessages = mocks.streamChat.mock.calls[1][1];
    expect(secondMessages.some((message: { role: string }) => message.role === "assistant")).toBe(true);
    expect(secondMessages[secondMessages.length - 1]).toMatchObject({
      role: "user",
      content: "Why is that the right method?",
    });
  });

  it("shows a friendly error and keeps the page usable", async () => {
    mocks.streamChat.mockImplementation(async (_system, _messages, callbacks) => {
      callbacks.onError("I couldn't read that image. Try a clearer photo or type the question.");
    });

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Solve my question" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Try a clearer photo/);
    });
    expect(screen.getByRole("button", { name: "Solve my question" })).toBeInTheDocument();
  });
});
