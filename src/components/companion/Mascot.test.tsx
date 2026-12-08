import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Mascot, type MascotState } from "./Mascot";

const states: MascotState[] = [
  "idle",
  "listening",
  "thinking",
  "happy",
  "encouraging",
  "concerned",
  "sleeping",
];

describe("Mascot", () => {
  it("is hidden from assistive technology when used decoratively", () => {
    const { container } = render(<Mascot />);
    const root = container.firstElementChild as HTMLElement;

    expect(root).toHaveAttribute("aria-hidden", "true");
    expect(root).not.toHaveAttribute("role");
  });

  it("exposes a name when it carries meaning", () => {
    const { container } = render(<Mascot decorative={false} />);
    const root = container.firstElementChild as HTMLElement;

    expect(root).toHaveAttribute("role", "img");
    expect(root).toHaveAccessibleName("Kito, your study companion");
    expect(root).not.toHaveAttribute("aria-hidden");
  });

  it("accepts a custom accessible label", () => {
    const { container } = render(<Mascot decorative={false} label="Kito is thinking" />);
    expect(container.firstElementChild).toHaveAccessibleName("Kito is thinking");
  });

  it("sizes the sprite from the size prop", () => {
    const { container } = render(<Mascot size={72} />);
    const root = container.firstElementChild as HTMLElement;
    const svg = container.querySelector("svg");

    expect(root.style.width).toBe("72px");
    expect(root.style.height).toBe("72px");
    expect(svg).toHaveAttribute("width", "72");
    expect(svg).toHaveAttribute("height", "72");
  });

  it("gives each instance unique gradient ids so two mascots do not share fills", () => {
    const { container } = render(
      <div>
        <Mascot />
        <Mascot />
      </div>,
    );
    const ids = Array.from(container.querySelectorAll("linearGradient, radialGradient")).map(
      (node) => node.id,
    );

    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("renders every state without changing the base artwork", () => {
    for (const state of states) {
      const { container, unmount } = render(<Mascot state={state} decorative={false} />);
      const svg = container.querySelector("svg");

      expect(svg, state).not.toBeNull();
      // The body path is the anchor of the character; it must survive every state.
      expect(svg?.querySelectorAll("path").length, state).toBeGreaterThan(4);
      expect(container.firstElementChild).toHaveAttribute("role", "img");
      unmount();
    }
  });

  it("shows thinking dots only while thinking", () => {
    const idle = render(<Mascot state="idle" />);
    const idleCircles = idle.container.querySelectorAll("circle").length;
    idle.unmount();

    const thinking = render(<Mascot state="thinking" />);
    const thinkingCircles = thinking.container.querySelectorAll("circle").length;

    // Three extra animated dots sit above the head in the thinking state.
    expect(thinkingCircles).toBeGreaterThanOrEqual(idleCircles + 3);
  });
});
