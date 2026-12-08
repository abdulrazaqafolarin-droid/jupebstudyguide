import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEmptyDocument } from "@/lib/whiteboard";
import { WhiteboardCanvas, type WhiteboardCanvasHandle } from "./WhiteboardCanvas";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const baseProps = {
  boardId: "board-1",
  document: createEmptyDocument(),
  color: "#1f2937",
  width: 3,
  onCommitStroke: () => {},
  onEraseStart: () => {},
  onEraseAt: () => {},
  onViewportChange: () => {},
};

describe("WhiteboardCanvas", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders the drawing canvas instead of crashing", () => {
    render(<WhiteboardCanvas {...baseProps} tool="pen" />);

    const canvas = screen.getByRole("application", { name: "Whiteboard drawing canvas" });
    expect(canvas).toBeInTheDocument();
    expect(canvas).toHaveAttribute("tabindex", "0");
  });

  it("commits a freehand stroke from pointer down, move and up", () => {
    const onCommitStroke = vi.fn();
    render(
      <WhiteboardCanvas {...baseProps} tool="pen" onCommitStroke={onCommitStroke} />,
    );
    const canvas = screen.getByRole("application");

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10, pressure: 0.5 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 40, clientY: 30, pressure: 0.6 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 40, clientY: 30 });

    expect(onCommitStroke).toHaveBeenCalledTimes(1);
    const stroke = onCommitStroke.mock.calls[0][0];
    expect(stroke.tool).toBe("pen");
    expect(stroke.points.length).toBeGreaterThanOrEqual(1);
  });

  it("adds a text annotation and commits it on Enter", () => {
    const onCommitStroke = vi.fn();
    const onTextEditingChange = vi.fn();
    render(
      <WhiteboardCanvas
        {...baseProps}
        tool="text"
        onCommitStroke={onCommitStroke}
        onTextEditingChange={onTextEditingChange}
      />,
    );
    const canvas = screen.getByRole("application");

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 20, clientY: 20 });
    const editor = screen.getByRole("textbox", { name: "Write a text annotation" });
    expect(onTextEditingChange).toHaveBeenCalledWith(true);

    fireEvent.change(editor, { target: { value: "F = ma" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(onTextEditingChange).toHaveBeenLastCalledWith(false);
    expect(onCommitStroke).toHaveBeenCalledTimes(1);
    expect(onCommitStroke.mock.calls[0][0]).toMatchObject({ tool: "text", text: "F = ma" });
  });

  it("does not commit an empty text annotation", () => {
    const onCommitStroke = vi.fn();
    render(<WhiteboardCanvas {...baseProps} tool="text" onCommitStroke={onCommitStroke} />);
    const canvas = screen.getByRole("application");

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 20, clientY: 20 });
    const editor = screen.getByRole("textbox", { name: "Write a text annotation" });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(onCommitStroke).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Write a text annotation" })).toBeNull();
  });

  it("cancels a text annotation on Escape", () => {
    const onCommitStroke = vi.fn();
    render(<WhiteboardCanvas {...baseProps} tool="text" onCommitStroke={onCommitStroke} />);
    const canvas = screen.getByRole("application");

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 20, clientY: 20 });
    const editor = screen.getByRole("textbox", { name: "Write a text annotation" });
    fireEvent.change(editor, { target: { value: "draft" } });
    fireEvent.keyDown(editor, { key: "Escape" });

    expect(onCommitStroke).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Write a text annotation" })).toBeNull();
  });

  it("commits the current note when the student clicks elsewhere on the canvas", () => {
    const onCommitStroke = vi.fn();
    render(<WhiteboardCanvas {...baseProps} tool="text" onCommitStroke={onCommitStroke} />);
    const canvas = screen.getByRole("application");

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 20, clientY: 20 });
    fireEvent.change(screen.getByRole("textbox", { name: "Write a text annotation" }), {
      target: { value: "first note" },
    });

    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 220, clientY: 180 });

    expect(onCommitStroke).toHaveBeenCalledTimes(1);
    expect(onCommitStroke.mock.calls[0][0]).toMatchObject({ tool: "text", text: "first note" });
    // A fresh editor is ready for the second note rather than losing the first.
    expect(screen.getByRole("textbox", { name: "Write a text annotation" })).toHaveValue("");
  });

  it("erases from the pointer position and clears on pointer up", () => {
    const onEraseStart = vi.fn();
    const onEraseAt = vi.fn();
    render(
      <WhiteboardCanvas
        {...baseProps}
        tool="eraser"
        onEraseStart={onEraseStart}
        onEraseAt={onEraseAt}
      />,
    );
    const canvas = screen.getByRole("application");

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 25, clientY: 25 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 60, clientY: 40 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    expect(onEraseStart).toHaveBeenCalledTimes(1);
    expect(onEraseAt).toHaveBeenCalledTimes(2);
    expect(onEraseAt.mock.calls[0][1]).toBeGreaterThan(0);
  });

  it("pans with arrow keys and zooms from the keyboard", () => {
    const onViewportChange = vi.fn();
    const document = { ...createEmptyDocument(), viewport: { x: 100, y: 80, zoom: 1 } };
    render(
      <WhiteboardCanvas
        {...baseProps}
        document={document}
        tool="pen"
        onViewportChange={onViewportChange}
      />,
    );
    const canvas = screen.getByRole("application");

    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    expect(onViewportChange).toHaveBeenCalledWith({ x: 60, y: 80, zoom: 1 });

    fireEvent.keyDown(canvas, { key: "ArrowUp", shiftKey: true });
    expect(onViewportChange).toHaveBeenCalledWith({ x: 100, y: 200, zoom: 1 });

    fireEvent.keyDown(canvas, { key: "+" });
    expect(onViewportChange).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 1.25 }));
  });

  it("exposes imperative fit, zoom and size helpers", () => {
    const ref = createRef<WhiteboardCanvasHandle>();
    const onViewportChange = vi.fn();
    render(
      <WhiteboardCanvas {...baseProps} tool="pen" ref={ref} onViewportChange={onViewportChange} />,
    );

    expect(ref.current).not.toBeNull();
    expect(ref.current?.getSize()).toEqual({ width: 1, height: 1 });
    expect(ref.current?.getSnapshot()).toBeNull();

    onViewportChange.mockClear();
    ref.current?.resetZoom();
    expect(onViewportChange).toHaveBeenCalledTimes(1);
  });
});
