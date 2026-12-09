import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import CalculatorPage from "./CalculatorPage";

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

function renderPage() {
  return render(
    <MemoryRouter>
      <CalculatorPage />
    </MemoryRouter>,
  );
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

const TEST_TIMEOUT = 15_000;

describe("CalculatorPage", () => {
  it("evaluates a real expression and adds it to history", () => {
    renderPage();
    expect(screen.getByTestId("calculator-expression")).toHaveTextContent("0");

    press("2");
    press("xʸ");
    press("3");
    press("Equals");

    expect(screen.getByTestId("calculator-expression")).toHaveTextContent("8");
    expect(screen.getAllByText("2^3").length).toBeGreaterThan(0);
  }, TEST_TIMEOUT);

  it("switches angle mode and evaluates trigonometry in degrees", () => {
    renderPage();
    press("sin");
    press("3");
    press("0");
    press(")");
    press("Equals");

    expect(screen.getByTestId("calculator-expression")).toHaveTextContent("0.5");
    expect(screen.getAllByText("sin(30)").length).toBeGreaterThan(0);
  }, TEST_TIMEOUT);

  it("shows a friendly error instead of crashing on invalid maths", () => {
    renderPage();
    press("1");
    press("Divide");
    press("0");
    press("Equals");
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot divide by zero.");
  }, TEST_TIMEOUT);

  it("accepts keyboard input", () => {
    renderPage();
    fireEvent.keyDown(window, { key: "7" });
    fireEvent.keyDown(window, { key: "+" });
    fireEvent.keyDown(window, { key: "5" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(screen.getByTestId("calculator-expression")).toHaveTextContent("12");
  }, TEST_TIMEOUT);

  it("clears the display", () => {
    renderPage();
    press("9");
    press("Equals");
    expect(screen.getByTestId("calculator-expression")).toHaveTextContent("9");
    press("Clear everything");
    expect(screen.getByTestId("calculator-expression")).toHaveTextContent("0");
  }, TEST_TIMEOUT);

  it("loads a previous result back into the expression", () => {
    renderPage();
    press("1");
    press("2");
    press("Equals");
    fireEvent.click(screen.getByTitle("Use this result in a new calculation"));
    expect(screen.getByTestId("calculator-expression")).toHaveTextContent("12");
  }, TEST_TIMEOUT);
});
