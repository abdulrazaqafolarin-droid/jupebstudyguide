import { describe, expect, it } from "vitest";
import {
  CAMERA_MAX_ZOOM,
  CAMERA_MIN_ZOOM,
  clampPan,
  clampZoom,
  fitZoom,
  nextZoomLevel,
  pinchZoom,
} from "./board-camera";

describe("board camera", () => {
  it("clamps zoom to the readable range", () => {
    expect(clampZoom(0.1)).toBe(CAMERA_MIN_ZOOM);
    expect(clampZoom(9)).toBe(CAMERA_MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("steps through the preset levels and wraps", () => {
    expect(nextZoomLevel(1)).toBe(1.25);
    expect(nextZoomLevel(2)).toBe(0.75);
  });

  it("clamps pan so the paper cannot disappear", () => {
    const state = clampPan({ zoom: 2, x: 10_000, y: -10_000 }, { width: 300, height: 300 }, { width: 300, height: 300 });
    expect(Math.abs(state.x)).toBeLessThanOrEqual(225);
    expect(Math.abs(state.y)).toBeLessThanOrEqual(225);
  });

  it("fits the paper and handles pinch", () => {
    expect(fitZoom({ width: 300, height: 600 }, { width: 600, height: 600 })).toBe(0.55);
    expect(pinchZoom({ zoom: 1, x: 0, y: 0 }, 100, 150).zoom).toBe(1.5);
  });
});
