/**
 * Shared teaching-flow prompts for every Rutex tutor surface: Discuss mode
 * (normal, build-up and campus-gossip styles) and Teach the tutor.
 *
 * The short system-prompt block is intentionally concise so it fits inside the
 * whiteboard's live voice-call prompt budget; the explicit user prompts carry
 * the fuller behaviour for each selected flow.
 */

export type DiscussModeChoiceId = "normal" | "build_up" | "gossip";

export interface DiscussModeChoice {
  id: DiscussModeChoiceId;
  label: string;
  shortLabel: string;
  description: string;
}

export const DISCUSS_MODE_CHOICES: ReadonlyArray<DiscussModeChoice> = [
  {
    id: "normal",
    label: "Normal teacher–student discussion",
    shortLabel: "Normal discussion",
    description: "A calm back-and-forth: short points and one question at a time.",
  },
  {
    id: "build_up",
    label: "Build up on this",
    shortLabel: "Build up on this",
    description: "Start from what you already know and add one layer at a time.",
  },
  {
    id: "gossip",
    label: "Gossip discussion mode",
    shortLabel: "Gossip mode",
    description: "Fun campus/class gossip framing — still accurate and school-appropriate.",
  },
];

export const TUTOR_PROCESS_MODES_PROMPT = `## Study Modes
When the student selects a mode, announce it and stay in it until they switch:
- Discuss mode: announce it, then discuss one point at a time with short back-and-forth questions. Styles: normal teacher-student discussion; Build up on this (start from what the student knows and add one layer at a time); playful campus/class Gossip discussion mode (fun school-gossip framing, still accurate and appropriate).
- Teach the tutor: become a naturally curious student. Ask the learner to explain, ask layered why/how/what-if questions, assess accuracy and reasoning, gently name exact mistakes or gaps, re-teach only what needs repair, then give a clear grounded summary.
Never skip the mode announcement.`;

export const WHITEBOARD_PROCESS_MODES_PROMPT = `## Study modes
When I choose Discuss or Teach the tutor, announce it and stay in it. Discuss: short one-point turns (normal, Build up on this, or accurate campus/class Gossip). Teach the tutor: become a curious student; ask me to explain, probe why/how/what-if, assess gaps, fix mistakes, re-teach only what needs repair, then summarize. Keep the board valid and retain useful board content.`;

export function buildDiscussModePrompt(
  choice: DiscussModeChoiceId,
  context?: string | null,
): string {
  const subject = context?.trim() ? ` about ${context.trim()}` : "";
  if (choice === "gossip") {
    return `[Mode: Discuss — Gossip discussion mode]
Let's switch into Discuss mode — specifically Gossip discussion mode${subject}. First announce clearly that we are entering Discuss mode and that this is the fun campus/class Gossip discussion mode. Then start immediately in a playful campus-gossip style, like sharing what "everyone in class is whispering about"${subject}. Keep it school-appropriate, accurate and never invent secrets, real-person gossip or exam leaks. Teach one idea at a time through the gossip framing, ask me a short question to pass the story on, and stay in this mode until I change it.`;
  }
  if (choice === "build_up") {
    return `[Mode: Discuss — Build up on this]
Let's switch into Discuss mode — specifically "Build up on this"${subject}. First announce clearly that we are entering Discuss mode and using Build up on this. Then start from what I already know${subject ? ` about ${context!.trim()}` : ""}, ask me to contribute one piece, and add the next layer only after my response. Build progressively from simple to exam-ready, connect each new layer to my answer, and stay in this discussion mode until I change it.`;
  }
  return `[Mode: Discuss — Normal teacher–student discussion]
Let's switch into Discuss mode — specifically a normal teacher–student discussion${subject}. First announce clearly that we are entering Discuss mode and doing a normal teacher–student discussion. Then begin a balanced back-and-forth: make one short teaching point, ask me one question, listen to my reply, and respond to what I actually said. Keep it conversational rather than a long lecture, and stay in this mode until I change it.`;
}

export function buildTeachTutorPrompt(context?: string | null): string {
  const subject = context?.trim() ? ` about ${context.trim()}` : "";
  return `[Mode: Teach the tutor]
Let's switch into Teach the tutor mode${subject}. First announce briefly that the roles are reversing: I will be the teacher and you are now my naturally curious student. Invite me to explain${subject} in my own words, and wait for my explanation instead of lecturing first.

After I explain:
- Act like a genuinely curious student, not an examiner reading a script.
- Ask one layered question at a time — start with what/why, then how, then what-if or an edge case.
- Assess my explanation for accuracy, completeness, reasoning and exam precision.
- Tell me clearly what was correct and strong.
- Gently name the exact mistake, misconception or gap, and explain why it matters.
- Re-teach only the part that needs repair with a clearer example or analogy, then ask me to explain that part again.
- At the end, ground me with a short, accurate summary of the correct model, a simple understanding rating (Strong / Growing / Needs work) and one concrete next step.

Stay in Teach the tutor mode until I switch modes.`;
}

export function buildModePrompt(
  mode: "discuss" | "teach_tutor",
  options: { discussChoice?: DiscussModeChoiceId; context?: string | null } = {},
): string {
  if (mode === "teach_tutor") return buildTeachTutorPrompt(options.context);
  return buildDiscussModePrompt(options.discussChoice ?? "normal", options.context);
}
