import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { AvatarCommand } from "@/lib/avatar-director";
import { RutexAvatarGLB } from "./RutexAvatarGLB";

vi.mock("./TutorAvatar3D", () => ({
  TutorAvatar3D: () => <div data-testid="procedural-avatar" />,
}));

const command: AvatarCommand = {
  behavior: "idle",
  gesture: "idle",
  focus: "student",
  target: null,
  anchor: { x: 400, y: 700, height: 720, layout: "margin", side: "right" },
  speaking: 0,
  resizing: false,
  scrolling: false,
  status: "preview",
  highlight: null,
  greetKey: "",
};

describe("RutexAvatarGLB", () => {
  it("does not start rendering while inactive", () => {
    const { container } = render(<RutexAvatarGLB command={command} active={false} />);
    expect(container.querySelector("[data-rutex-avatar-glb]")).not.toBeNull();
    expect(screen.queryByTestId("procedural-avatar")).toBeNull();
  });

  it("falls back to the procedural avatar when WebGL is unavailable", async () => {
    // jsdom has no WebGL, so the effect hands off to TutorAvatar3D (mocked here).
    render(<RutexAvatarGLB command={command} active />);
    expect(await screen.findByTestId("procedural-avatar")).toBeTruthy();
    expect(document.querySelector("[data-rutex-avatar-glb]")).toBeNull();
  });
});
