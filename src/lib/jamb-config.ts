// Complete JAMB UTME subject catalogue. Every subject below has verified
// syllabus content and a reviewed question bank in the JAMB workspace.
// This order mirrors the verified JAMB reference sheet and source folder:
// Mathematics first, then English, followed by the remaining subjects in the
// same order as the reference table.
export const JAMB_QUESTION_BANK_SUBJECTS = [
  "mathematics",
  "use_of_english",
  "chemistry",
  "physics",
  "biology",
  "geography",
  "literature_in_english",
  "economics",
  "commerce",
  "accounts",
  "government",
  "crk",
  "agricultural_science",
  "irk",
  "history",
  "fine_arts",
  "music",
  "french",
  "yoruba",
  "igbo",
  "arabic",
  "home_economics",
  "hausa",
  "computer_studies",
  "physical_education",
] as const;

export type JambSubject = (typeof JAMB_QUESTION_BANK_SUBJECTS)[number];

/** Subjects a learner can pin as a focus during onboarding. */
/** Optional focus subjects: English is compulsory and pinned separately. */
export const JAMB_SUBJECTS = JAMB_QUESTION_BANK_SUBJECTS.filter(
  (subject) => subject !== "use_of_english",
);

export type JambSubjectTone = "language" | "science" | "social" | "arts" | "vocational";

export const JAMB_SUBJECT_INFO: Record<JambSubject, {
  label: string;
  icon: string;
  description: string;
  tone: JambSubjectTone;
  compulsory?: boolean;
}> = {
  use_of_english: {
    label: "Use of English",
    icon: "📘",
    description: "Comprehension, lexis and structure, oral forms and communication",
    tone: "language",
    compulsory: true,
  },
  mathematics: {
    label: "Mathematics",
    icon: "📐",
    description: "Number, algebra, geometry, trigonometry, calculus and statistics",
    tone: "science",
  },
  physics: {
    label: "Physics",
    icon: "⚛️",
    description: "Mechanics, electricity, waves and modern physics",
    tone: "science",
  },
  chemistry: {
    label: "Chemistry",
    icon: "🧪",
    description: "Matter, reactions, calculations and organic chemistry",
    tone: "science",
  },
  biology: {
    label: "Biology",
    icon: "🧬",
    description: "Cells, organisms, ecology and human biology",
    tone: "science",
  },
  agricultural_science: {
    label: "Agricultural Science",
    icon: "🌾",
    description: "Crop and animal production, soils, farm tools and agricultural economics",
    tone: "science",
  },
  geography: {
    label: "Geography",
    icon: "🌍",
    description: "Physical and human geography, maps, climate and regional studies",
    tone: "social",
  },
  economics: {
    label: "Economics",
    icon: "📊",
    description: "Micro and macroeconomics, markets, money and development",
    tone: "social",
  },
  commerce: {
    label: "Commerce",
    icon: "🛒",
    description: "Trade, business organisation, finance and commercial services",
    tone: "social",
  },
  accounts: {
    label: "Principles of Accounts",
    icon: "🧾",
    description: "Bookkeeping, trial balance, final accounts and accounting concepts",
    tone: "social",
  },
  government: {
    label: "Government",
    icon: "🏛️",
    description: "Constitutions, institutions, political ideas and public administration",
    tone: "social",
  },
  literature_in_english: {
    label: "Literature in English",
    icon: "📖",
    description: "Drama, poetry, prose and literary appreciation",
    tone: "arts",
  },
  history: {
    label: "History",
    icon: "🏺",
    description: "Nigerian, West African and world history from early times",
    tone: "arts",
  },
  crk: {
    label: "Christian Religious Knowledge",
    icon: "✝️",
    description: "Biblical themes, Christian doctrine and religious living",
    tone: "arts",
  },
  irk: {
    label: "Islamic Religious Knowledge",
    icon: "☪️",
    description: "Qur'an, Hadith, Islamic law and religious practice",
    tone: "arts",
  },
  fine_arts: {
    label: "Fine Arts",
    icon: "🎨",
    description: "Drawing, design, colour, art history and appreciation",
    tone: "arts",
  },
  music: {
    label: "Music",
    icon: "🎵",
    description: "Rudiments, harmony, history and African music traditions",
    tone: "arts",
  },
  french: {
    label: "French",
    icon: "🇫🇷",
    description: "Comprehension, grammar, vocabulary and written expression",
    tone: "language",
  },
  yoruba: {
    label: "Yoruba",
    icon: "🪶",
    description: "Language, literature and culture of the Yoruba people",
    tone: "language",
  },
  igbo: {
    label: "Igbo",
    icon: "🪘",
    description: "Language, literature and culture of the Igbo people",
    tone: "language",
  },
  hausa: {
    label: "Hausa",
    icon: "🐎",
    description: "Language, literature and culture of the Hausa people",
    tone: "language",
  },
  arabic: {
    label: "Arabic",
    icon: "🕌",
    description: "Arabic comprehension, grammar and composition",
    tone: "language",
  },
  home_economics: {
    label: "Home Economics",
    icon: "🍳",
    description: "Food and nutrition, clothing, home management and family living",
    tone: "vocational",
  },
  computer_studies: {
    label: "Computer Studies",
    icon: "💻",
    description: "Hardware, software, networks, data and computer ethics",
    tone: "vocational",
  },
  physical_education: {
    label: "Physical Education",
    icon: "🏃",
    description: "Anatomy, exercise physiology, sports skills and health education",
    tone: "vocational",
  },
};

export const JAMB_SUBJECT_TONE_CLASSES: Record<JambSubjectTone, {
  border: string;
  hoverBorder: string;
  hoverBackground: string;
  iconBackground: string;
  text: string;
  bg: string;
}> = {
  language: {
    border: "border-primary/25",
    hoverBorder: "hover:border-primary",
    hoverBackground: "hover:bg-primary/5",
    iconBackground: "bg-primary/10",
    text: "text-primary",
    bg: "bg-primary",
  },
  science: {
    border: "border-chemistry/25",
    hoverBorder: "hover:border-chemistry",
    hoverBackground: "hover:bg-chemistry/5",
    iconBackground: "bg-chemistry/10",
    text: "text-chemistry",
    bg: "bg-chemistry",
  },
  social: {
    border: "border-physics/25",
    hoverBorder: "hover:border-physics",
    hoverBackground: "hover:bg-physics/5",
    iconBackground: "bg-physics/10",
    text: "text-physics",
    bg: "bg-physics",
  },
  arts: {
    border: "border-math/25",
    hoverBorder: "hover:border-math",
    hoverBackground: "hover:bg-math/5",
    iconBackground: "bg-math/10",
    text: "text-math",
    bg: "bg-math",
  },
  vocational: {
    border: "border-accent/25",
    hoverBorder: "hover:border-accent",
    hoverBackground: "hover:bg-accent/5",
    iconBackground: "bg-accent/10",
    text: "text-accent",
    bg: "bg-accent",
  },
};

const JAMB_SUBJECT_SET = new Set<string>(JAMB_QUESTION_BANK_SUBJECTS);

export function isJambSubject(value: unknown): value is JambSubject {
  return typeof value === "string" && JAMB_SUBJECT_SET.has(value);
}

export function getJambSubjectInfo(subject: string) {
  return isJambSubject(subject)
    ? JAMB_SUBJECT_INFO[subject]
    : { label: subject, icon: "📚", description: "", tone: "science" as JambSubjectTone };
}

export const JAMB_TARGET_EXAM_YEAR = 2027;
export const JAMB_INITIAL_QUESTION_PAGE_SIZE = 20;
export const JAMB_CBT_MAX_QUESTIONS = 40;

export interface JambCbtPracticeConfig {
  subject: JambSubject;
  questionCount: 10 | 20 | 40;
  durationMinutes: 10 | 20 | 40 | 60;
}

export const JAMB_CBT_PRACTICE_PRESETS: Array<{
  questionCount: JambCbtPracticeConfig["questionCount"];
  durationMinutes: JambCbtPracticeConfig["durationMinutes"];
  label: string;
}> = [
  { questionCount: 10, durationMinutes: 10, label: "Quick practice · 10 questions" },
  { questionCount: 20, durationMinutes: 20, label: "Focused practice · 20 questions" },
  { questionCount: 40, durationMinutes: 40, label: "Extended practice · 40 questions" },
];

export const JAMB_FULL_MOCK_ENABLED = false;
export const JAMB_SYLLABUS_VERIFIED = true;
