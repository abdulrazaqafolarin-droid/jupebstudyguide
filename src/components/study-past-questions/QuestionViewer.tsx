import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { AITutor, type AITutorMessage } from "@/components/AITutor";
import { motion, AnimatePresence } from "framer-motion";
import {
  ChevronLeft, Bookmark, BookmarkCheck, RotateCcw, Check, Bot, Sparkles,
} from "lucide-react";
import type { StudyQuestion, StudyCategory } from "@/types/study-questions";
import type { Subject, Question } from "@/types/question";

import { cn } from "@/lib/utils";
import { ImageAnswerInput } from "./ImageAnswerInput";
import { QuestionMath } from "@/components/QuestionMath";
import { QuestionPrompt } from "@/components/QuestionPrompt";
import { gradeAnswer, gradeObjectiveAnswer, percentageScore } from "@/lib/answer-scoring";
import { getStudyQuestionDisplayNumber } from "@/lib/study-question-numbering";
import { QuestionOptions } from "./QuestionOptions";
import { QuestionJumpGrid } from "./QuestionJumpGrid";
import { QuestionStudyProgress } from "./QuestionStudyProgress";
import { QuestionStudyNavigation } from "./QuestionStudyNavigation";

interface AnswerEntry {
  questionId: string;
  answer: string;
  isCorrect: boolean;
  isGradable?: boolean;
}

interface QuestionViewerProps {
  questions: StudyQuestion[];
  subject: Subject;
  timer?: { state: string; formatted: string; progress: number; remaining: number };
  onAnswer?: (questionId: string, answer: string) => void;
  onComplete?: (answers: AnswerEntry[]) => void;
  onBack?: () => void;
  onRestart?: () => void;
  isBookmarked?: (id: string) => boolean;
  onToggleBookmark?: (id: string) => void;
  aiConversations?: Record<string, AITutorMessage[]>;
  onAIConversationChange?: (questionId: string, messages: AITutorMessage[]) => void;
}

const SLIDE_VARIANTS = {
  enter: (dir: number) => ({ x: dir * 60, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (dir: number) => ({ x: dir * -60, opacity: 0 }),
};

export function QuestionViewer({
  questions,
  subject,
  timer,
  onAnswer,
  onComplete,
  onBack,
  onRestart,
  isBookmarked,
  onToggleBookmark,
  aiConversations,
  onAIConversationChange,
}: QuestionViewerProps) {
  const [current, setCurrent] = useState(0);
  const [direction, setDirection] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [theoryAnswers, setTheoryAnswers] = useState<Record<string, string>>({});
  const [submittedTheory, setSubmittedTheory] = useState<Set<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [results, setResults] = useState<AnswerEntry[]>([]);
  const [showJumpGrid, setShowJumpGrid] = useState(false);
  const [showAITutor, setShowAITutor] = useState(false);
  // Practical question headers still render their own image gallery.
  const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set());
  const handleImageError = useCallback((url: string) => {
    setBrokenImages((previous) => new Set(previous).add(url));
  }, []);
  // Both JUPEB and JAMB use the same prompt renderer so stored image-layout
  // metadata cannot hide a valid written question when its image is unavailable.
  const renderQuestionMedia = useCallback((q: StudyQuestion) => (
    <QuestionPrompt
      question={q}
      alt="Question illustration"
      textClassName="text-base font-medium leading-relaxed"
    />
  ), []);

  const scrollRef = useRef<HTMLDivElement>(null);

  const question = questions[current];
  const category = question?.category ?? "objective";
  const total = questions.length;
  const answeredCount = useMemo(() => {
    let count = Object.keys(answers).length;
    for (const q of questions) {
      if (submittedTheory.has(q.id)) { count++; continue; }
      if (q.subQuestions && q.subQuestions.every(sq => submittedTheory.has(sq.id))) { count++; }
    }
    return count;
  }, [questions, answers, submittedTheory]);
  const allAnswered = answeredCount >= total;

  const goTo = useCallback((idx: number, dir: number) => {
    const clamped = Math.max(0, Math.min(idx, Math.max(0, total - 1)));
    setDirection(dir);
    setCurrent(clamped);
    setShowJumpGrid(false);
  }, [total]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [current]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (showJumpGrid) return;
      if (e.key === "ArrowLeft" && current > 0) goTo(current - 1, -1);
      if (e.key === "ArrowRight" && current < total - 1) goTo(current + 1, 1);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [current, total, showJumpGrid, goTo]);

  const handleMCQSelect = useCallback((optionLabel: string) => {
    const q = questions[current];
    if (!q || submitted) return;
    const newAnswers = { ...answers, [q.id]: optionLabel };
    setAnswers(newAnswers);
    onAnswer?.(q.id, optionLabel);
  }, [current, questions, submitted, answers, onAnswer]);

  const handleTheoryAnswer = useCallback((qId: string, text: string) => {
    setTheoryAnswers((prev) => ({ ...prev, [qId]: text }));
  }, []);

  const handleSubmitTheory = useCallback((qId: string, text?: string) => {
    const answerText = text ?? theoryAnswers[qId] ?? "";
    if (!answerText.trim()) return;
    setSubmittedTheory((prev) => new Set(prev).add(qId));
    onAnswer?.(qId, answerText);
  }, [theoryAnswers, onAnswer]);

  const handleSubmitAll = useCallback(() => {
    const all: AnswerEntry[] = questions.map((q) => {
      const answer = answers[q.id] ?? theoryAnswers[q.id] ?? "";
      const { isCorrect, isGradable } = q.category === "objective"
        ? gradeObjectiveAnswer(answer, q.correctAnswer, q.options)
        : gradeAnswer(answer, q.correctAnswer);
      return { questionId: q.id, answer, isCorrect, isGradable };
    });
    setResults(all);
    setSubmitted(true);
    onComplete?.(all);
  }, [questions, answers, theoryAnswers, onComplete]);

  const handleRestart = useCallback(() => {
    setAnswers({});
    setTheoryAnswers({});
    setSubmittedTheory(new Set());
    setSubmitted(false);
    setResults([]);
    setCurrent(0);
    setDirection(0);
    onRestart?.();
  }, [onRestart]);

  const allSubmittedSubQuestions = useMemo(() => {
    const ids = new Set<string>();
    for (const q of questions) {
      if (q.subQuestions) {
        const allSubs = q.subQuestions.every(sq => submittedTheory.has(sq.id));
        if (allSubs) ids.add(q.id);
      }
    }
    return ids;
  }, [questions, submittedTheory]);

  const bookmark = isBookmarked?.(question?.id ?? "");
  const userAnswer = answers[question?.id ?? ""];
  const answerResult = question?.category === "objective"
    ? gradeObjectiveAnswer(userAnswer, question.correctAnswer, question.options)
    : gradeAnswer(userAnswer, question?.correctAnswer);
  const { isGradable: isAnswerGradable, isCorrect: isAnswerCorrect } = answerResult;

  if (!questions.length) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <p className="text-muted-foreground">No questions available.</p>
      </div>
    );
  }

  if (submitted) {
    const correct = results.filter((r) => r.isGradable !== false && r.isCorrect).length;
    const gradableCount = results.filter((r) => r.isGradable !== false).length;
    const score = percentageScore(results);
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-6"
      >
        <div className="text-center py-8">
          <div className="text-4xl font-bold mb-2">
            {score === null ? "—" : `${score}%`}
          </div>
          <p className="text-muted-foreground">
            {correct} of {gradableCount} gradable questions correct
          </p>
          {gradableCount < results.length && (
            <p className="text-xs text-muted-foreground mt-1">
              {results.length - gradableCount} question(s) excluded because no verified answer key matches the available options.
            </p>
          )}
        </div>
        <div className="space-y-3 max-h-[400px] overflow-y-auto">
          {results.map((r, i) => {
            const q = questions[i];
            return (
              <div
                key={r.questionId}
                className={`p-4 rounded-xl border ${
                  r.isGradable === false
                    ? "border-border bg-muted/30"
                    : r.isCorrect
                      ? "border-green-500/30 bg-green-50/50 dark:bg-green-950/20"
                      : "border-red-500/30 bg-red-50/50 dark:bg-red-950/20"
                }`}
              >
                <p className="text-sm font-medium mb-1">
                  Q{getStudyQuestionDisplayNumber(questions, i)}. {q.question}
                </p>
                <p className="text-xs text-muted-foreground">
                  Your answer: <span className="font-mono">{r.answer || "(skipped)"}</span>
                </p>
                {r.isGradable === false ? (
                  <p className="text-xs text-muted-foreground mt-0.5">Not graded — no verified answer key matches the available options.</p>
                ) : q.correctAnswer && (
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {r.isCorrect ? "Correct" : `Correct answer: ${q.correctAnswer}`}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <button
          onClick={handleRestart}
          className="flex items-center gap-2 mx-auto px-5 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors active:scale-[0.97]"
        >
          <RotateCcw className="h-4 w-4" />
          Try Again
        </button>
      </motion.div>
    );
  }

  return (
    <>
      <QuestionJumpGrid
        isOpen={showJumpGrid}
        items={questions.map((item, index) => ({
          id: item.id,
          label: String(getStudyQuestionDisplayNumber(questions, index)),
          answered: Boolean(answers[item.id]) ||
            submittedTheory.has(item.id) ||
            allSubmittedSubQuestions.has(item.id),
        }))}
        currentIndex={current}
        onClose={() => setShowJumpGrid(false)}
        onSelect={(index) => goTo(index, index > current ? 1 : -1)}
      />

      <div ref={scrollRef} className="space-y-4 pb-24 overflow-y-auto">
        <div className="flex items-center gap-2 sm:gap-3">
          {onBack && (
            <button
              onClick={onBack}
              className="flex-shrink-0 p-2 rounded-lg hover:bg-accent transition-colors active:scale-[0.97]"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          <QuestionStudyProgress
            questionLabel={`Q${getStudyQuestionDisplayNumber(questions, current)}/${total}`}
            answeredLabel={`${answeredCount}/${total}`}
            progress={total > 0 ? (answeredCount / total) * 100 : 0}
            onJump={() => setShowJumpGrid(true)}
          />
          {onToggleBookmark && (
            <button
              onClick={() => onToggleBookmark(question.id)}
              className="flex-shrink-0 p-2 rounded-lg hover:bg-accent transition-colors active:scale-[0.97]"
            >
              {bookmark ? (
                <BookmarkCheck className="h-5 w-5 text-primary" />
              ) : (
                <Bookmark className="h-5 w-5 text-muted-foreground" />
              )}
            </button>
          )}
          <button
            onClick={() => setShowAITutor(true)}
            className="flex-shrink-0 p-2 rounded-lg hover:bg-accent transition-colors active:scale-[0.97]"
            aria-label="Ask AI Tutor"
          >
            <Bot className="h-5 w-5 text-muted-foreground" />
          </button>
        </div>

        <AnimatePresence mode="wait" custom={direction}>
          <motion.div
            key={question.id}
            custom={direction}
            variants={SLIDE_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className="space-y-5 protected-study-content"
            onCopy={(event) => { if (!(event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable='true']"))) event.preventDefault(); }}
            onCut={(event) => { if (!(event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable='true']"))) event.preventDefault(); }}
            onContextMenu={(event) => { if (!(event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable='true']"))) event.preventDefault(); }}
            onDragStart={(event) => event.preventDefault()}
          >
            <div>
              {category === "practical" && (
                ((question.title || "").trim() || (question.objective || "").trim() ||
                  (question.apparatus && question.apparatus.length > 0) ||
                  (question.procedure || "").trim()) && (
                <div className="mb-4 p-4 rounded-xl bg-muted/50 border space-y-3">
                  {((question.imageUrls?.length ? question.imageUrls : question.imageUrl ? [question.imageUrl] : [])
                    .filter((url) => !brokenImages.has(url))).length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(question.imageUrls?.length ? question.imageUrls : question.imageUrl ? [question.imageUrl] : [])
                        .filter((url) => !brokenImages.has(url))
                        .map((url, index) => (
                          <img
                            key={url + index}
                            src={url}
                            alt={"Practical question illustration " + (index + 1)}
                            className="w-full max-h-64 object-contain rounded-lg"
                            loading="lazy"
                            onError={() => handleImageError(url)}
                          />
                        ))}
                    </div>
                  )}
                  <p className="font-semibold text-lg"><QuestionMath content={question.title || ""} inline /></p>
                  <p className="text-sm text-muted-foreground"><QuestionMath content={question.objective || ""} inline /></p>
                  {question.apparatus && question.apparatus.length > 0 && (
                    <div>
                      <p className="text-xs font-medium text-muted-foreground mb-1">Apparatus:</p>
                      <ul className="list-disc list-inside text-sm text-muted-foreground space-y-0.5">
                        {question.apparatus.map((a, i) => (
                          <li key={i}><QuestionMath content={a} inline /></li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <QuestionMath content={question.procedure || ""} className="text-sm" />
                </div>
                ))}
              {category === "practical" && question.subQuestions ? (
                <div className="space-y-4">
                  {question.subQuestions.map((sq, i) => {
                    const isSubmitted = submittedTheory.has(sq.id);
                    return (
                      <div key={sq.id} className="space-y-2">
                        <p className="text-sm font-medium">
                          {i + 1}. <QuestionMath content={sq.text} inline />
                        </p>
                        {isSubmitted ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-green-600 dark:text-green-400">
                            <Check className="h-3 w-3" /> Submitted
                          </span>
                        ) : (
                          <ImageAnswerInput
                            question={{ ...question, id: sq.id, question: sq.text }}
                            questionId={sq.id}
                            subject={subject}
                            onSubmit={(text) => handleSubmitTheory(sq.id, text)}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : category === "objective" ? (
                <div className="space-y-3">
                  <div
                    className="max-h-[42vh] overflow-y-auto overscroll-contain touch-pan-y pr-1"
                    aria-label="Scrollable question content"
                  >
                    {renderQuestionMedia(question)}
                  </div>
                  <div
                    className="max-h-[42vh] overflow-y-auto overscroll-contain touch-pan-y pr-1 space-y-2"
                    aria-label="Scrollable answer options"
                  >
                    <QuestionOptions
                      options={question.options}
                      selectedOption={answers[question.id]}
                      feedback={{
                        gradable: Boolean(answers[question.id]) && isAnswerGradable,
                        isCorrect: isAnswerCorrect,
                        correctOption: question.correctAnswer,
                      }}
                      disabled={submitted}
                      onSelect={handleMCQSelect}
                    />
                    </div>
                    {answers[question.id] && (
                      <div className="space-y-3 pt-2">
                        <div className={cn(
                          "p-3 rounded-xl border",
                          !isAnswerGradable
                            ? "border-border bg-muted/30"
                            : isAnswerCorrect
                              ? "border-green-500/30 bg-green-50/50 dark:bg-green-950/20"
                              : "border-red-500/30 bg-red-50/50 dark:bg-red-950/20"
                        )}>
                          <p className={cn(
                            "text-sm font-medium",
                            !isAnswerGradable
                              ? "text-muted-foreground"
                              : isAnswerCorrect ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"
                          )}>
                            {!isAnswerGradable ? "Not scored" : isAnswerCorrect ? "Correct!" : "Incorrect"}
                          </p>
                          {isAnswerGradable && !isAnswerCorrect && question.correctAnswer && (
                            <p className="text-xs text-muted-foreground mt-1">
                              The correct answer is <span className="font-mono font-medium text-green-600 dark:text-green-400">
                                {question.correctAnswer}
                              </span>
                            </p>
                          )}
                          {!isAnswerGradable && (
                            <p className="text-xs text-muted-foreground mt-1">
                              No verified answer key matches the listed options, so this question will not affect your score.
                            </p>
                          )}
                        </div>
                        {question.explanation && (
                          <div className="p-3 rounded-xl bg-card border">
                            <p className="text-xs font-medium text-muted-foreground mb-1">Explanation</p>
                            <QuestionMath content={question.explanation} className="text-sm leading-relaxed" />
                          </div>
                        )}
                        <button
                          onClick={() => setShowAITutor(true)}
                          className="inline-flex items-center gap-2 text-sm text-primary hover:text-primary/80 transition-colors font-medium bg-primary/5 hover:bg-primary/10 px-3 py-1.5 rounded-lg"
                        >
                          <Bot className="w-4 h-4" />
                          <span>Need a deeper explanation?</span>
                          <Sparkles className="w-3 h-3 text-accent" />
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                <div className="space-y-3">
                  <div
                    className="max-h-[42vh] overflow-y-auto overscroll-contain touch-pan-y pr-1"
                    aria-label="Scrollable question content"
                  >
                    {renderQuestionMedia(question)}
                  </div>
                  {submittedTheory.has(question.id) ? (
                    <div className="space-y-3">
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-green-600 dark:text-green-400">
                        <Check className="h-3 w-3" /> Submitted
                      </span>
                      {(question.answerGuide || question.explanation) ? (
                        <div className="p-3 rounded-xl bg-card border">
                          <p className="text-xs font-medium text-muted-foreground mb-1">Answer Guide</p>
                          <QuestionMath content={question.answerGuide || question.explanation || ""} className="text-sm leading-relaxed whitespace-pre-line" />
                        </div>
                      ) : (
                        <div className="p-3 rounded-xl bg-card border">
                          <p className="text-sm text-muted-foreground leading-relaxed">No model answer is available for this question yet. Compare your answer with the marking points in your notes, or ask the AI tutor below.</p>
                        </div>
                      )}
                      <button
                        onClick={() => setShowAITutor(true)}
                        className="inline-flex items-center gap-2 text-sm text-primary hover:text-primary/80 transition-colors font-medium bg-primary/5 hover:bg-primary/10 px-3 py-1.5 rounded-lg"
                      >
                        <Bot className="w-4 h-4" />
                        <span>Need a deeper explanation?</span>
                        <Sparkles className="w-3 h-3 text-accent" />
                      </button>
                    </div>
                  ) : (
                    <ImageAnswerInput
                      question={question}
                      questionId={question.id}
                      subject={subject}
                      onSubmit={(text) => handleSubmitTheory(question.id, text)}
                    />
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>

      <QuestionStudyNavigation
        onPrevious={() => goTo(current - 1, -1)}
        onNext={() => goTo(current + 1, 1)}
        previousDisabled={current === 0}
        nextDisabled={current >= total - 1}
        progressLabel={!allAnswered ? `${answeredCount}/${total}` : undefined}
        submitLabel={allAnswered ? "Submit All" : undefined}
        onSubmit={allAnswered ? handleSubmitAll : undefined}
      />
      <AITutor
        question={question as unknown as Question}
        isOpen={showAITutor}
        onClose={() => setShowAITutor(false)}
        initialMessages={aiConversations?.[question.id] ?? []}
        onMessagesChange={(messages, questionId) => onAIConversationChange?.(questionId, messages)}
      />
    </>
  );
}
