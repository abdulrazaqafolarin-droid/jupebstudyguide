import {
  BookOpen,
  Check,
  PenLine,
  TrendingUp,
  Users,
  Zap,
} from "lucide-react";

/**
 * Every toolkit slide leads somewhere real. Routes are per-programme so the
 * JUPEB and JAMB dashboards each open their own surface.
 */
export const STUDY_TOOLKIT_SLIDES = [
  {
    id: "questions",
    icon: BookOpen,
    title: "Past-question library",
    description: "Practise with the full published question bank for your selected programme.",
    detail: "Find questions, practise by subject and build familiarity with the exam.",
    accent: "primary",
    eyebrow: "A library built for practice",
    artworkCaption: "Explore by subject",
    actionLabel: "Open library",
    route: { jupeb: "/past-questions", jamb: "/jamb/past-questions" },
  },
  {
    id: "progress",
    icon: TrendingUp,
    title: "Study progress tracking",
    description: "Keep track of your learning, revision and areas that need more attention.",
    detail: "See how your preparation is moving and know which topics deserve another look.",
    accent: "accent",
    eyebrow: "See how far you have come",
    artworkCaption: "Keep your momentum",
    actionLabel: "Open stats",
    route: { jupeb: "/stats", jamb: "/jamb/stats" },
  },
  {
    id: "cbt",
    icon: Zap,
    title: "Quizzes and CBT practice",
    description: "Build speed and confidence with practice sessions and exam-style tests.",
    detail: "Test what you know and get comfortable answering under exam-style conditions.",
    accent: "violet",
    eyebrow: "Turn practice into confidence",
    artworkCaption: "Practise with purpose",
    actionLabel: "Start practice",
    route: { jupeb: "/past-questions", jamb: "/jamb/cbt/setup" },
  },
  {
    id: "revision",
    icon: Check,
    title: "Revision cards",
    description: "Revisit important questions and strengthen long-term recall.",
    detail: "Keep key ideas close and make revision easier to return to.",
    accent: "sky",
    eyebrow: "Make important ideas stick",
    artworkCaption: "Recall it with confidence",
    actionLabel: "Open saved questions",
    route: { jupeb: "/past-questions?view=bookmarks", jamb: "/jamb/past-questions?view=bookmarks" },
  },
  {
    id: "whiteboard",
    icon: PenLine,
    title: "Whiteboard working",
    description: "Sketch problems by hand and ask Kito to check your working.",
    detail: "Draw, annotate and reason visually — then get a hint, not the answer.",
    accent: "primary",
    eyebrow: "Think it through on canvas",
    artworkCaption: "Sketch, then check",
    actionLabel: "Open whiteboard",
    route: { jupeb: "/whiteboard", jamb: "/jamb/whiteboard" },
  },
  {
    id: "community",
    icon: Users,
    title: "Friends and classmates",
    description: "Chat, connect and stay in touch with people preparing alongside you.",
    detail: "Share the journey, exchange ideas and keep each other motivated.",
    accent: "amber",
    eyebrow: "Better together",
    artworkCaption: "Learn alongside others",
    actionLabel: "Open friends",
    route: { jupeb: "/friends", jamb: "/jamb/friends" },
  },
] as const;

export type StudyToolkitSlide = (typeof STUDY_TOOLKIT_SLIDES)[number];

/** Shared count so plan copy never drifts from the actual slide list. */
export const STUDY_TOOLKIT_SLIDE_COUNT = STUDY_TOOLKIT_SLIDES.length;
