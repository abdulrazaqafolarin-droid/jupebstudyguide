/**
 * The teaching-tool catalogue.
 *
 * These are the board's own tools, not the model's hidden functions: each one
 * has a real renderer, a loading label and a starter prompt. The launcher and
 * the lesson plan both read from this single list so a tool cannot be advertised
 * without being implemented.
 */

import type { BoardLesson, BoardVisualKind, WhiteboardProgram } from "./whiteboard-tutor";

export type BoardToolId =
  | "diagram"
  | "graph"
  | "geometry3d"
  | "table"
  | "chemistry"
  | "interactive"
  | "timeline"
  | "annotate"
  | "checkpoint";

export interface BoardToolDefinition {
  id: BoardToolId;
  label: string;
  description: string;
  /** Short example shown on the launcher. */
  starter: string;
  /** The visual renderer this tool produces, when it has one. */
  visualKind?: BoardVisualKind;
}

export const BOARD_TOOL_CATALOG: ReadonlyArray<BoardToolDefinition> = [
  {
    id: "diagram",
    label: "Diagram",
    description: "Label the parts and connect them with clear arrows.",
    starter: "Draw a labelled diagram of the process, with clear arrows and short labels, and explain each part.",
    visualKind: "diagram",
  },
  {
    id: "graph",
    label: "Graph",
    description: "Plot the relationship and mark the important point.",
    starter: "Plot the relationship on a graph and show what the gradient means.",
    visualKind: "graph",
  },
  {
    id: "geometry3d",
    label: "3D figure",
    description: "Show a shaded 3D solid from an angle students can read.",
    starter: "Show the solid in shaded 3D, label its dimensions, and explain the angle or length being asked for.",
    visualKind: "geometry3d",
  },
  {
    id: "table",
    label: "Table",
    description: "Compare cases side by side.",
    starter: "Compare the two cases in a table and tell me which one applies.",
    visualKind: "table",
  },
  {
    id: "chemistry",
    label: "Equation",
    description: "Balance and annotate a reaction.",
    starter: "Write the balanced equation and explain the conditions.",
    visualKind: "chemistry",
  },
  {
    id: "interactive",
    label: "Simulation",
    description: "Drag a value and watch the result change.",
    starter: "Build a small simulation I can drag to see how the result changes.",
    visualKind: "interactive",
  },
  {
    id: "timeline",
    label: "Process",
    description: "Break a process into ordered stages.",
    starter: "Break the process into ordered stages and explain each one.",
    visualKind: "timeline",
  },
  {
    id: "annotate",
    label: "Mark it",
    description: "Circle, underline and cross out on the board.",
    starter: "Circle the command word and cross out the trap in this question.",
  },
  {
    id: "checkpoint",
    label: "Checkpoint",
    description: "Pause and check understanding before moving on.",
    starter: "Teach it in live mode and check my understanding as you go.",
  },
];

export function boardTool(id: BoardToolId): BoardToolDefinition {
  return BOARD_TOOL_CATALOG.find((tool) => tool.id === id) ?? BOARD_TOOL_CATALOG[0];
}

export function toolPrompt(
  id: BoardToolId,
  program: WhiteboardProgram = "jupeb",
  subject?: string | null,
): string {
  const tool = boardTool(id);
  const exam = program === "jamb" ? "JAMB" : "JUPEB";
  const context = subject ? ` in ${subject}` : "";
  return `${tool.starter} Use a ${tool.label.toLowerCase()} on the whiteboard and teach it for ${exam}${context}.`;
}

const LOADING_LABELS: Record<BoardToolId, string> = {
  diagram: "Sketching the diagram",
  graph: "Plotting the graph",
  geometry3d: "Turning the solid",
  table: "Laying out the comparison",
  chemistry: "Balancing the equation",
  interactive: "Wiring the simulation",
  timeline: "Ordering the stages",
  annotate: "Marking the key words",
  checkpoint: "Writing a checkpoint",
};

export function toolLoadingLabel(id: BoardToolId): string {
  return LOADING_LABELS[id];
}

export function toolLoadingLabels(): string[] {
  return BOARD_TOOL_CATALOG.map((tool) => LOADING_LABELS[tool.id]);
}

/** Which tools actually appear in a finished board. */
export function toolsUsedInBoard(lesson: BoardLesson | null): BoardToolId[] {
  if (!lesson) return [];
  const used = new Set<BoardToolId>();
  for (const step of lesson.steps) {
    if (step.annotations?.length) used.add("annotate");
    if (step.visual) {
      const match = BOARD_TOOL_CATALOG.find((tool) => tool.visualKind === step.visual?.kind);
      if (match) used.add(match.id);
    }
  }
  if (lesson.questions?.length) used.add("checkpoint");
  return Array.from(used);
}

/** Counts the rich objects in a board for the end-of-lesson stats. */
export function countBoardVisuals(lesson: BoardLesson | null): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const step of lesson?.steps ?? []) {
    if (step.visual) counts[step.visual.kind] = (counts[step.visual.kind] ?? 0) + 1;
    if (step.annotations?.length) {
      counts.annotations = (counts.annotations ?? 0) + step.annotations.length;
    }
  }
  return counts;
}

/** A single-line status for a tool run in the plan preview. */
export function toolRunStatus(
  state: "queued" | "running" | "done" | "failed",
  id: BoardToolId,
): string {
  const label = LOADING_LABELS[id];
  switch (state) {
    case "running":
      return `${label}…`;
    case "done":
      return `${boardTool(id).label} ready`;
    case "failed":
      return `${boardTool(id).label} unavailable`;
    default:
      return `${boardTool(id).label} queued`;
  }
}
