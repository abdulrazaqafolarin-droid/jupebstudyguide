import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { BoardRichText } from "./BoardRichText";
import { boardNarrationUnitsForBody } from "@/lib/lesson-narration";

const RICH_BODY = [
  "## **The idea**",
  "",
  "Voltage is $V = IR$ and `R = V/I` here.",
  "",
  "- Read the **word**",
  "",
  "```",
  "x = 2 + y",
  "```",
  "",
  "$$a = \\frac{v}{t}$$",
  "",
  "| Name | Value |",
  "| --- | --- |",
  "| *force* | $F = ma$ |",
].join("\n");

describe("BoardRichText narration units", () => {
  it("renders one narration unit per spoken board token group in reading order", () => {
    const units = boardNarrationUnitsForBody(RICH_BODY);
    expect(units).toHaveLength(19);
    render(<BoardRichText content={RICH_BODY} activeBoardTokenIndex={0} />);

    const rendered = Array.from(
      document.querySelectorAll<HTMLElement>("[data-board-narration-unit]"),
    );
    expect(
      rendered.map((element) => Number(element.getAttribute("data-board-narration-unit"))),
    ).toEqual(units.map((_, index) => index));
    expect(document.querySelectorAll('[data-board-narration-active="true"]')).toHaveLength(1);
    expect(rendered[0].textContent).toBe("The");
    expect(
      rendered[0].getAttribute("data-board-narration-active"),
    ).toBe("true");
  });

  it("uses the same unit ids while the chalk is still revealing hidden words", () => {
    const { rerender } = render(
      <BoardRichText content="Alpha beta gamma" activeBoardTokenIndex={2} reveal={5} />,
    );
    expect(screen.queryByText("gamma")).toBeNull();
    expect(document.querySelector('[data-board-narration-active="true"]')).toBeNull();

    rerender(<BoardRichText content="Alpha beta gamma" activeBoardTokenIndex={2} />);
    const active = document.querySelector<HTMLElement>(
      '[data-board-narration-active="true"]',
    );
    expect(active).not.toBeNull();
    expect(active?.getAttribute("data-board-narration-unit")).toBe("2");
    expect(active?.textContent).toBe("gamma");
  });

  it("strips board markers and keeps the legacy plain DOM when no board word is active", () => {
    render(
      <BoardRichText
        content={"Alpha [board]beta[/board] gamma [board"}
        activeBoardTokenIndex={null}
      />,
    );
    expect(document.body.textContent).toContain("Alpha beta gamma");
    expect(document.body.textContent).not.toMatch(/\[board/i);
    expect(document.querySelector("[data-board-narration-unit]")).toBeNull();
    expect(document.querySelector("[data-board-narration-active]")).toBeNull();
  });
});
