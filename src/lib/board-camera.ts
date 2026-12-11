/**
 * Board camera.
 *
 * The camera is a small, clamped pan/zoom model. Zoom never goes below 0.55
 * (the note text becomes unreadable) or above 2.0 (the paper turns into one
 * giant letter). Panning is clamped so the paper cannot be dragged completely
 * off screen.
 */

export const CAMERA_MIN_ZOOM = 0.55;
export const CAMERA_MAX_ZOOM = 2;
export const CAMERA_DEFAULT_ZOOM = 1;
export const CAMERA_LEVELS = [0.75, 1, 1.25, 1.5, 2] as const;
export const PAN_THRESHOLD_PX = 3;

export interface CameraState {
  zoom: number;
  x: number;
  y: number;
}

export const DEFAULT_CAMERA: CameraState = {
  zoom: CAMERA_DEFAULT_ZOOM,
  x: 0,
  y: 0,
};

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return CAMERA_DEFAULT_ZOOM;
  return Math.min(CAMERA_MAX_ZOOM, Math.max(CAMERA_MIN_ZOOM, value));
}

export function zoomIn(state: CameraState): CameraState {
  return { ...state, zoom: clampZoom(Math.round((state.zoom + 0.25) * 100) / 100) };
}

export function zoomOut(state: CameraState): CameraState {
  return { ...state, zoom: clampZoom(Math.round((state.zoom - 0.25) * 100) / 100) };
}

/** Steps through the preset levels, wrapping at the top. */
export function nextZoomLevel(current: number): number {
  const index = CAMERA_LEVELS.findIndex((level) => level >= current - 0.001);
  if (index < 0) return CAMERA_LEVELS[CAMERA_LEVELS.length - 1];
  return CAMERA_LEVELS[(index + 1) % CAMERA_LEVELS.length];
}

/** Clamps pan so at least a quarter of the paper stays visible. */
export function clampPan(
  state: CameraState,
  viewport: { width: number; height: number },
  content: { width: number; height: number },
): CameraState {
  const zoom = clampZoom(state.zoom);
  const scaledWidth = content.width * zoom;
  const scaledHeight = content.height * zoom;
  const maxX = Math.max(0, (scaledWidth - viewport.width) / 2 + viewport.width * 0.25);
  const maxY = Math.max(0, (scaledHeight - viewport.height) / 2 + viewport.height * 0.25);
  return {
    zoom,
    x: Math.min(maxX, Math.max(-maxX, state.x)),
    y: Math.min(maxY, Math.max(-maxY, state.y)),
  };
}

export function panBy(
  state: CameraState,
  dx: number,
  dy: number,
  viewport: { width: number; height: number },
  content: { width: number; height: number },
): CameraState {
  if (Math.abs(dx) < PAN_THRESHOLD_PX && Math.abs(dy) < PAN_THRESHOLD_PX) return state;
  return clampPan({ ...state, x: state.x + dx, y: state.y + dy }, viewport, content);
}

/** Two-finger pinch: ratio of distances, clamped around the starting state. */
export function pinchZoom(
  start: CameraState,
  startDistance: number,
  currentDistance: number,
): CameraState {
  if (startDistance <= 0) return start;
  return { ...start, zoom: clampZoom(start.zoom * (currentDistance / startDistance)) };
}

/** Fits the paper inside the viewport without going below the minimum zoom. */
export function fitZoom(
  viewport: { width: number; height: number },
  content: { width: number; height: number },
): number {
  if (!content.width || !content.height) return CAMERA_DEFAULT_ZOOM;
  return clampZoom(Math.min(viewport.width / content.width, viewport.height / content.height, 1));
}

export function cameraTransform(state: CameraState): string {
  return `translate(${state.x.toFixed(2)}px, ${state.y.toFixed(2)}px) scale(${state.zoom.toFixed(3)})`;
}

export function isZoomed(state: CameraState): boolean {
  return Math.abs(state.zoom - CAMERA_DEFAULT_ZOOM) > 0.001 || Math.abs(state.x) > 0.5 || Math.abs(state.y) > 0.5;
}
