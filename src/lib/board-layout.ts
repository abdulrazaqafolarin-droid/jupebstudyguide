/**
 * Board column packing.
 *
 * Solvely lays the paper out in columns with a hard pixel ceiling rather than
 * a fixed "two notes per page". These helpers estimate a note's height and pack
 * notes (and their gated checkpoints) into pages that fit the viewport without
 * splitting a note.
 */

import type { BoardLesson, BoardQuestion, BoardStep, BoardVisual } from "./whiteboard-tutor";

export const MAX_COLUMN_HEIGHT = 1_160;
export const COLUMN_GAP = 48;
export const CHECKPOINT_GAP = 24;
export const IMAGE_MAX_WIDTH = 528;
export const IMAGE_MAX_HEIGHT = 440;
export const IMAGE_CAPTION_HEIGHT = 22;
export const TEXT_MAX_WIDTH = 720;

export const VISUAL_HEIGHTS: Record<BoardVisual["kind"], number> = {
  diagram: 250,
  graph: 270,
  geometry3d: 280,
  table: 190,
  chemistry: 130,
  interactive: 250,
  timeline: 200,
  image: 300,
  embed: 300,
};

function textLines(text: string, charsPerLine = 46): number {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / charsPerLine));
}

export function estimateVisualHeight(visual: BoardVisual | undefined): number {
  if (!visual) return 0;
  if (visual.kind === "table") {
    return 52 + visual.rows.length * 26 + (visual.caption ? IMAGE_CAPTION_HEIGHT : 0);
  }
  if (visual.kind === "timeline") {
    return 46 + visual.steps.length * 34 + (visual.caption ? IMAGE_CAPTION_HEIGHT : 0);
  }
  if (visual.kind === "chemistry") {
    return 96 + (visual.conditions ? 26 : 0) + (visual.caption ? IMAGE_CAPTION_HEIGHT : 0);
  }
  if (visual.kind === "interactive") {
    return 110 + visual.controls.length * 38 + (visual.readouts.length ? 34 : 0);
  }
  if (visual.kind === "embed") {
    return (visual.height ?? VISUAL_HEIGHTS.embed) + (visual.caption ? IMAGE_CAPTION_HEIGHT : 0);
  }
  if (visual.kind === "image") return Math.min(IMAGE_MAX_HEIGHT, 240) + IMAGE_CAPTION_HEIGHT;
  return VISUAL_HEIGHTS[visual.kind] ?? 220;
}

/** Rough height of one rendered note, including label, body and visual. */
export function estimateStepHeight(
  step: BoardStep,
  { compact = false }: { compact?: boolean } = {},
): number {
  const label = 24;
  const padding = compact ? 20 : 28;
  const body = step.body ? textLines(step.body, compact ? 38 : 46) * (compact ? 17 : 19) : 0;
  const latex = step.latex ? 42 : 0;
  const visual = estimateVisualHeight(step.visual);
  const objects = (step.objects?.length ?? 0) * 56;
  const annotations = step.annotations?.length ? 12 : 0;
  return Math.min(720, padding + label + body + latex + visual + objects + annotations);
}

export function estimateCheckpointHeight(question: BoardQuestion): number {
  if (question.kind === "short_answer") return 154;
  return 96 + question.options.length * 34;
}

export interface StepPagePlan {
  steps: BoardStep[];
  /** Question ids that belong after a step on this page. */
  checkpointIds: string[];
  estimatedHeight: number;
}

export interface StepPaginationOptions {
  /** The usable height of the scroll body. */
  maxHeight?: number;
  /** Force a page size, used by short phone layouts and tests. */
  perPage?: number;
  compact?: boolean;
  /** Include gated checkpoints in the height estimate. */
  includeCheckpoints?: boolean;
}

/**
 * Packs steps into pages. A note is never split. If one note is taller than
 * the page it still gets its own page, because clipping a note is worse than
 * scrolling one.
 */
export function paginateStepsByHeight(
  steps: BoardStep[],
  questions: BoardQuestion[] = [],
  {
    maxHeight = MAX_COLUMN_HEIGHT,
    perPage,
    compact = false,
    includeCheckpoints = true,
  }: StepPaginationOptions = {},
): StepPagePlan[] {
  if (!steps.length) return [{ steps: [], checkpointIds: [], estimatedHeight: 0 }];
  if (perPage && perPage > 0) {
    const pages: StepPagePlan[] = [];
    for (let index = 0; index < steps.length; index += perPage) {
      const pageSteps = steps.slice(index, index + perPage);
      const lastStep = index + pageSteps.length;
      pages.push({
        steps: pageSteps,
        checkpointIds: questions
          .filter((question) => question.afterStep > index && question.afterStep <= lastStep)
          .map((question) => question.id),
        estimatedHeight: pageSteps.reduce((total, step) => total + estimateStepHeight(step, { compact }), 0),
      });
    }
    return pages;
  }

  const ceiling = Math.max(240, maxHeight);
  const pages: StepPagePlan[] = [];
  let current: BoardStep[] = [];
  let currentHeight = 0;
  let currentStart = 0;

  const flush = () => {
    if (!current.length) return;
    const end = currentStart + current.length;
    const checkpointIds = includeCheckpoints
      ? questions
          .filter((question) => question.afterStep > currentStart && question.afterStep <= end)
          .map((question) => question.id)
      : [];
    pages.push({
      steps: current,
      checkpointIds,
      estimatedHeight:
        currentHeight +
        checkpointIds.reduce((total, id) => {
          const question = questions.find((entry) => entry.id === id);
          return total + (question ? estimateCheckpointHeight(question) + CHECKPOINT_GAP : 0);
        }, 0),
    });
    current = [];
    currentHeight = 0;
    currentStart = end;
  };

  for (const step of steps) {
    const height = estimateStepHeight(step, { compact });
    if (current.length && currentHeight + height > ceiling) {
      flush();
      currentStart = pages.length
        ? pages.reduce((total, page) => total + page.steps.length, 0)
        : currentStart;
    }
    current.push(step);
    currentHeight += height;
  }
  flush();

  return pages.length ? pages : [{ steps: [], checkpointIds: [], estimatedHeight: 0 }];
}

/** The continuous-board column layout, used by the overview / print view. */
export function packColumns(
  steps: BoardStep[],
  {
    maxHeight = MAX_COLUMN_HEIGHT,
    gap = COLUMN_GAP,
    compact = false,
  }: { maxHeight?: number; gap?: number; compact?: boolean } = {},
): { columns: BoardStep[][]; height: number } {
  const columns: BoardStep[][] = [];
  let column: BoardStep[] = [];
  let height = 0;
  for (const step of steps) {
    const stepHeight = estimateStepHeight(step, { compact });
    if (column.length && height + gap + stepHeight > maxHeight) {
      columns.push(column);
      column = [];
      height = 0;
    }
    column.push(step);
    height += (column.length > 1 ? gap : 0) + stepHeight;
  }
  if (column.length) columns.push(column);
  return { columns, height };
}

/** Image sizing rule: never upscale past the paper's image box. */
export function fitImage(
  width: number,
  height: number,
  maxWidth = IMAGE_MAX_WIDTH,
  maxHeight = IMAGE_MAX_HEIGHT,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: maxWidth, height: maxHeight * 0.6 };
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** The number of notes a viewport can hold, clamped to Solvely's 1-2 rule. */
export function notesPerPage(availableHeight: number, stepHeights: number[]): number {
  if (!stepHeights.length) return 1;
  let total = 0;
  let count = 0;
  for (const height of stepHeights) {
    if (count > 0 && total + height > availableHeight) break;
    total += height;
    count += 1;
    if (count >= 2) break;
  }
  return Math.max(1, count);
}

/** A short board summary for the end sheet and transcript header. */
export function summarizeBoard(lesson: BoardLesson | null): string {
  if (!lesson) return "";
  if (lesson.summary) return lesson.summary;
  const labels = lesson.steps.map((step) => step.label).filter(Boolean);
  if (!labels.length) return lesson.title;
  return `${lesson.title}: ${labels.join(" → ")}`.slice(0, 240);
}
