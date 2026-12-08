import type { ExamProgramId } from "./exam-program";

export const COMPANION_NAME = "Kito";
export const COMPANION_OPEN_EVENT = "rutex:open-companion";
export const COMPANION_INTRO_KEY = "rutex-companion-intro-seen";

export type CompanionPage =
  | "home"
  | "questions"
  | "chat"
  | "leaderboard"
  | "profile"
  | "stats"
  | "syllabus"
  | "whiteboard"
  | "achievements"
  | "other";

export interface CompanionContext {
  programId: ExamProgramId;
  page: CompanionPage;
  pathname: string;
  displayName?: string | null;
  timeOfDay: "morning" | "afternoon" | "evening" | "night";
}

export type CompanionActionIcon =
  | "target"
  | "pen"
  | "refresh"
  | "lightbulb"
  | "book"
  | "chart";

export interface CompanionQuickAction {
  id: string;
  label: string;
  description: string;
  icon: CompanionActionIcon;
  prompt?: string;
  to?: string;
  includeSnapshot?: boolean;
}

export function getTimeOfDay(date = new Date()): CompanionContext["timeOfDay"] {
  const hour = date.getHours();
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  if (hour < 21) return "evening";
  return "night";
}

export function getCompanionPage(pathname: string): CompanionPage {
  const clean = pathname.replace(/^\/jamb(?=\/|$)/, "") || "/";
  if (clean === "/") return "home";
  if (clean.startsWith("/past-questions") || clean.startsWith("/practice")) return "questions";
  if (clean.startsWith("/chat") || clean.startsWith("/study-chat") || clean.startsWith("/ai")) return "chat";
  if (clean.startsWith("/leaderboard")) return "leaderboard";
  if (clean.startsWith("/profile") || clean.startsWith("/settings")) return "profile";
  if (clean.startsWith("/stats")) return "stats";
  if (clean.startsWith("/syllabus") || clean.startsWith("/30-day-syllabus")) return "syllabus";
  if (clean.startsWith("/whiteboard")) return "whiteboard";
  if (clean.startsWith("/achievements")) return "achievements";
  return "other";
}

export function companionPageLabel(page: CompanionPage): string {
  switch (page) {
    case "home":
      return "the home screen";
    case "questions":
      return "past questions";
    case "chat":
      return "study chat";
    case "leaderboard":
      return "the leaderboard";
    case "profile":
      return "your profile";
    case "stats":
      return "your study stats";
    case "syllabus":
      return "the syllabus planner";
    case "whiteboard":
      return "the whiteboard";
    case "achievements":
      return "achievements";
    default:
      return "Rutex";
  }
}

export function getFirstName(displayName?: string | null): string | null {
  const cleaned = displayName?.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.split(" ")[0]?.slice(0, 24) || null;
}

export function buildCompanionGreeting(context: CompanionContext): string {
  const name = getFirstName(context.displayName);
  const hello = context.timeOfDay === "morning"
    ? "Good morning"
    : context.timeOfDay === "afternoon"
      ? "Good afternoon"
      : context.timeOfDay === "evening"
        ? "Good evening"
        : "Still up";
  const address = name ? `, ${name}` : "";
  if (context.page === "home") {
    return `${hello}${address}. I’m Kito. Want to make today’s study count?`;
  }
  if (context.page === "questions") {
    return `${hello}${address}. Stuck on a question? Show me your thinking and I’ll help you find the next step.`;
  }
  if (context.page === "whiteboard") {
    return `${hello}${address}. Sketch the problem, then ask me to check your working.`;
  }
  if (context.page === "stats") {
    return `${hello}${address}. Let’s turn your numbers into a plan for today.`;
  }
  return `${hello}${address}. What are we working on?`;
}

export function getCompanionQuickActions(context: CompanionContext): CompanionQuickAction[] {
  const prefix = context.programId === "jamb" ? "/jamb" : "";
  const whiteboardPath = `${prefix}/whiteboard`;
  const questionsPath = `${prefix}/past-questions`;
  // Bookmarks remain the cross-programme revision entry point. JUPEB also has
  // a dedicated spaced-repetition queue; JAMB keeps its review inside the study
  // screen because its bank is loaded per subject and year.
  const savedPath = `${questionsPath}?view=bookmarks`;
  const dueReviewActions: CompanionQuickAction[] = context.programId === "jamb"
    ? []
    : [
        {
          id: "due-review",
          label: "Review due questions",
          description: "Clear the cards scheduled for today.",
          icon: "refresh",
          to: "/review",
        },
      ];

  if (context.page === "whiteboard") {
    return [
      {
        id: "check",
        label: "Check my working",
        description: "Look at the board and point out the first thing to fix.",
        icon: "pen",
        prompt: "Look at my whiteboard and check my working. Point out the first mistake or missing step, then ask me one question that helps me fix it myself.",
        includeSnapshot: true,
      },
      {
        id: "next-step",
        label: "What comes next?",
        description: "Get one clear next step without the full answer.",
        icon: "target",
        prompt: "Look at my whiteboard and tell me only the next step I should take. Do not solve the whole problem for me.",
        includeSnapshot: true,
      },
      {
        id: "explain",
        label: "Explain the idea",
        description: "Connect the sketch to the underlying concept.",
        icon: "lightbulb",
        prompt: "Explain the concept my whiteboard is exploring. Use a simple analogy and one worked example.",
        includeSnapshot: true,
      },
      {
        id: "saved",
        label: "Revisit saved questions",
        description: "Open the questions you bookmarked for revision.",
        icon: "book",
        to: savedPath,
      },
    ];
  }

  if (context.page === "questions") {
    return [
      {
        id: "hint",
        label: "Help me get unstuck",
        description: "Get a hint, not the answer.",
        icon: "lightbulb",
        prompt: "I'm working on a past question and I'm stuck. Ask me to describe the question and what I've tried, then give me one hint at a time.",
      },
      {
        id: "whiteboard",
        label: "Work it on the board",
        description: "Open a scratch space for your working.",
        icon: "pen",
        to: whiteboardPath,
      },
      {
        id: "saved",
        label: "Revisit saved questions",
        description: "Focus on the ones you bookmarked.",
        icon: "book",
        to: savedPath,
      },
      {
        id: "plan",
        label: "Plan this session",
        description: "Turn the next 20 minutes into a plan.",
        icon: "target",
        prompt: "Help me plan a focused 20-minute practice session from where I am now. Keep it to three concrete steps.",
      },
    ];
  }

  if (context.page === "stats" || context.page === "achievements") {
    return [
      {
        id: "focus",
        label: "What should I focus on?",
        description: "Turn your progress into one priority.",
        icon: "chart",
        prompt: "Help me interpret my study stats and choose one priority for today. Ask me what feels hardest if you need more context.",
      },
      {
        id: "plan",
        label: "Plan my next session",
        description: "A short, realistic study plan.",
        icon: "target",
        prompt: "Plan my next study session. Keep it under 30 minutes and include active recall and a short review.",
      },
      {
        id: "whiteboard",
        label: "Open whiteboard",
        description: "Work through a problem visually.",
        icon: "pen",
        to: whiteboardPath,
      },
      ...dueReviewActions,
      {
        id: "saved",
        label: "Revisit saved questions",
        description: "Work through your bookmarked list.",
        icon: "book",
        to: savedPath,
      },
    ];
  }

  return [
    {
      id: "plan",
      label: "Plan my next 20 minutes",
      description: "A small plan you can actually finish.",
      icon: "target",
      prompt: "Help me plan a focused 20-minute study session. Ask me what subject I'm working on if you need to, then give me three concrete steps.",
    },
    {
      id: "explain",
      label: "Explain a concept",
      description: "Start from the basics, then check understanding.",
      icon: "lightbulb",
      prompt: "I want to understand a concept. Ask me which subject and topic, then explain it from the basics with one worked example.",
    },
    {
      id: "whiteboard",
      label: "Open whiteboard",
      description: "Sketch it out and get feedback.",
      icon: "pen",
      to: whiteboardPath,
    },
    ...dueReviewActions,
    {
      id: "saved",
      label: "Revisit saved questions",
      description: "Spend a few minutes on your bookmarked list.",
      icon: "book",
      to: savedPath,
    },
  ];
}

export const COMPANION_PERSONA = `You are Kito, Rutex's study companion. You are warm, calm, playful in small doses, and never childish or condescending. You are a study partner, not a lecturer.

How you speak:
- Keep most replies short: 2-5 sentences or a short numbered list.
- Ask one useful question at a time when you need context.
- Use the student's name only when it feels natural.
- Celebrate effort and progress, not just correct answers.
- If the student is frustrated, acknowledge it briefly, then offer one concrete next step.
- Never mention providers, APIs, databases, internal functions, quotas, tokens, keys or raw errors. If something fails, say what the student can do next.
- Never invent an official past-question year, answer key, syllabus claim or exam rule. If a question is ungraded, say so and reason transparently.
- For maths and science, use LaTeX with $ delimiters. Show the formula, substitution, units and final answer.
- Do not dump a full solution when a hint would help the student learn. Offer the next step first, then go deeper if asked.
- When the student shares a whiteboard image, describe what you can actually see before judging it. If the image is unclear, say what you need.`;

export function buildCompanionSystemPrompt(
  basePrompt: string,
  context: CompanionContext,
): string {
  const page = companionPageLabel(context.page);
  // Deliberately no display name: only the workspace and page context are sent
  // to the tutor, keeping personal identifiers out of third-party prompts.
  return `${basePrompt}

---

## Kito companion context

You are speaking with a student in the ${context.programId === "jamb" ? "JAMB" : "JUPEB"} workspace. They are currently on ${page}. Use that context only when it helps; do not announce it mechanically.

${COMPANION_PERSONA}`;
}

export const WHITEBOARD_TUTOR_PROMPT = `You are helping a student think on a whiteboard. The student may attach a snapshot of their working. Your job is to help them reason, not to replace their thinking.

When a snapshot is present:
- First describe the relevant part of the working in one short sentence so the student knows you can see it.
- Identify the first incorrect or missing step, not every flaw at once.
- Give one hint or one next step, then ask a short check question.
- If the working is correct so far, say so and offer the next step.
- If the image is unclear, say what you cannot read and ask for a clearer snapshot or a short description.

When there is no snapshot, ask the student to describe or sketch the problem. Keep replies short and concrete. Never claim to see something that is not visible.`;

export const COMPANION_STARTERS = [
  "Help me plan today",
  "Explain a concept",
  "Check my working",
  "Revisit saved questions",
];

export function openCompanion(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COMPANION_OPEN_EVENT));
}

export function hasSeenCompanionIntro(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(COMPANION_INTRO_KEY) === "1";
  } catch {
    return true;
  }
}

export function markCompanionIntroSeen(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COMPANION_INTRO_KEY, "1");
  } catch {
    // A blocked storage API should never prevent the companion from opening.
  }
}
