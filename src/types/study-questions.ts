import type { Subject, Difficulty, MCQOption, QuestionImagePosition } from "./question";

export type StudyCategory = "objective" | "theory" | "practical";

export interface TheoryQuestion {
  id: string;
  subject: Subject;
  year: number;
  type: "theory";
  topic?: string;
  question: string;
  answerGuide: string;
  markScheme?: { point: string; marks: number }[];
  totalMarks: number;
  difficulty?: Difficulty;
}

export interface PracticalQuestion {
  id: string;
  subject: Subject;
  year: number;
  type: "practical";
  topic?: string;
  title: string;
  objective: string;
  apparatus?: string[];
  procedure: string;
  observations?: { label: string; value: string }[];
  questions: { id: string; text: string; answerGuide: string }[];
  totalMarks: number;
  difficulty?: Difficulty;
}

export interface StudyQuestion {
  id: string;
  subject: Subject;
  year: number;
  category: StudyCategory;
  topic?: string;
  sortOrder?: number;
  question: string;
  options?: MCQOption[];
  correctAnswer?: string;
  explanation?: string;
  answerGuide?: string;
  markScheme?: { point: string; marks: number }[];
  totalMarks?: number;
  title?: string;
  objective?: string;
  apparatus?: string[];
  procedure?: string;
  subQuestions?: { id: string; text: string; answerGuide: string }[];
  difficulty?: Difficulty;
  imageUrl?: string;
  /** Additional question images; imageUrl remains the legacy first-image field. */
  imageUrls?: string[];
  imagePosition?: QuestionImagePosition;
}

export interface YearData {
  year: number;
  subjects: Record<Subject, SubjectYearData>;
}

export interface SubjectYearData {
  objective: StudyQuestion[];
  theory: StudyQuestion[];
  practical: StudyQuestion[];
}

export interface StudyBookmark {
  questionId: string;
  createdAt: number;
  notes?: string;
}

export interface StudyProgressEntry {
  questionId: string;
  correct: boolean;
  timeSpent: number;
  attemptedAt: number;
}

export interface StudySessionData {
  subject: Subject;
  category: StudyCategory;
  year: number;
  totalQuestions: number;
  correct: number;
  startTime: number;
  endTime?: number;
  answers: { questionId: string; chosenAnswer?: string; isCorrect: boolean; timeSpent: number }[];
}

export interface SubjectMeta {
  subject: Subject;
  label: string;
  icon: string;
  gradient: string;
  lightGradient: string;
  color: string;
  description: string;
}

export const STUDY_SUBJECT_INFO: Record<Subject, SubjectMeta> = {
  physics: {
    subject: "physics",
    label: "Physics",
    icon: "⚛️",
    gradient: "from-physics/80 to-physics/30",
    lightGradient: "from-physics/10 to-physics/5",
    color: "hsl(var(--physics))",
    description: "Solve and master calculations",
  },
  chemistry: {
    subject: "chemistry",
    label: "Chemistry",
    icon: "🧪",
    gradient: "from-chemistry/80 to-chemistry/30",
    lightGradient: "from-chemistry/10 to-chemistry/5",
    color: "hsl(var(--chemistry))",
    description: "Explore reactions and equations",
  },
  biology: {
    subject: "biology",
    label: "Biology",
    icon: "🧬",
    gradient: "from-biology/80 to-biology/30",
    lightGradient: "from-biology/10 to-biology/5",
    color: "hsl(var(--biology))",
    description: "Understand life and organisms",
  },
  math: {
    subject: "math",
    label: "Mathematics",
    icon: "📐",
    gradient: "from-math/80 to-math/30",
    lightGradient: "from-math/10 to-math/5",
    color: "hsl(var(--math))",
    description: "Calculate and prove theorems",
  },
};

export const STUDY_YEARS = Array.from({ length: 13 }, (_, i) => 2014 + i);

/** Every JAMB past-question year present in the bank (1978–2026). */
export const JAMB_PAST_YEARS = Array.from({ length: 2026 - 1978 + 1 }, (_, i) => 1978 + i);
