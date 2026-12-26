import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BoardVisual } from "./BoardVisual";

describe("BoardVisual diagrams and 3D solids", () => {
  it("draws shaped nodes, curved bidirectional edges and labels", () => {
    const { container } = render(
      <BoardVisual
        visual={{
          kind: "diagram",
          title: "Water cycle",
          nodes: [
            { id: "water", label: "Water", x: 0.2, y: 0.5, shape: "box" },
            { id: "vapour", label: "Vapour", x: 0.5, y: 0.5, shape: "circle" },
            { id: "cloud", label: "Cloud", x: 0.8, y: 0.5, shape: "diamond" },
          ],
          edges: [
            { from: "water", to: "cloud", label: "evaporation", curved: true },
            { from: "cloud", to: "water", label: "rain", curved: true, bidirectional: true },
          ],
        }}
      />,
    );

    expect(screen.getByRole("img", { name: "Water cycle" })).toBeInTheDocument();
    expect(container.querySelector('[data-diagram-shape="diamond"]')).toBeTruthy();
    expect(container.querySelectorAll("marker")).toHaveLength(3);
    expect(container.querySelectorAll('path[d*=" Q "]')).toHaveLength(2);
    expect(screen.getByText("evaporation")).toBeInTheDocument();
    expect(screen.getByText("rain")).toBeInTheDocument();
  });

  it("draws shaded 3D solids with hidden edges, labels and axes", () => {
    const { container } = render(
      <BoardVisual
        visual={{
          kind: "geometry3d",
          title: "Solids",
          axes: true,
          points: [],
          edges: [],
          solids: [
            { kind: "cuboid", label: "Box", width: 4, height: 3, depth: 2, color: "blue" },
            { kind: "sphere", label: "Ball", x: -3, radius: 1, color: "mint" },
            { kind: "cylinder", label: "Can", x: 3, radius: 1, height: 2, color: "coral" },
          ],
        }}
      />,
    );

    expect(screen.getByRole("img", { name: "Solids" })).toBeInTheDocument();
    expect(container.querySelectorAll('[data-solid="cuboid"] polygon').length).toBeGreaterThan(0);
    expect(container.querySelector('[data-solid="cuboid"] line[stroke-dasharray="4 4"]')).toBeTruthy();
    expect(container.querySelector('[data-solid="sphere"] circle')).toBeTruthy();
    expect(container.querySelectorAll('[data-solid="cylinder"] polygon').length).toBeGreaterThan(0);
    expect(container.querySelectorAll("[data-axis]")).toHaveLength(3);
    expect(screen.getByText("Box")).toBeInTheDocument();
    expect(screen.getByText("Ball")).toBeInTheDocument();
    expect(screen.getByText("Can")).toBeInTheDocument();
  });
});
