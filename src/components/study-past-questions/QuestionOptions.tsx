import type { MCQOption } from "@/types/question";
import { QuestionMath } from "@/components/QuestionMath";

export interface QuestionOptionsFeedback {
  gradable: boolean;
  isCorrect?: boolean;
  correctOption?: string;
}

interface QuestionOptionsProps {
  options?: readonly MCQOption[];
  selectedOption?: string;
  feedback?: QuestionOptionsFeedback;
  disabled?: boolean;
  onSelect: (optionLabel: string) => void;
}

/**
 * Shared option presentation for JUPEB and JAMB Past Questions.
 * JAMB supplies feedback only after its protected answer-check endpoint responds;
 * this component never reads or derives an answer key itself.
 */
export function QuestionOptions({
  options = [],
  selectedOption,
  feedback,
  disabled = false,
  onSelect,
}: QuestionOptionsProps) {
  return (
    <div className="space-y-2">
      {options.map((option) => {
        const isSelected = selectedOption === option.label;
        const isApproved = feedback?.gradable === true &&
          feedback.correctOption?.toUpperCase() === option.label.toUpperCase();
        const isWrongSelection = feedback?.gradable === true &&
          isSelected && feedback.isCorrect === false;

        return (
          <button
            key={option.label}
            type="button"
            aria-pressed={isSelected}
            disabled={disabled}
            onClick={() => onSelect(option.label)}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-sm text-left transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.97] disabled:cursor-wait disabled:opacity-80 motion-reduce:active:scale-100 ${
              isApproved
                ? "border-green-500/50 bg-green-50/50 dark:bg-green-950/20 text-green-700 dark:text-green-300 font-medium"
                : isWrongSelection
                  ? "border-red-500/50 bg-red-50/50 dark:bg-red-950/20 text-red-700 dark:text-red-300 font-medium"
                  : isSelected
                    ? "border-primary/50 bg-primary/5 text-primary font-medium"
                    : "border-border bg-card hover:bg-accent/50"
            }`}
          >
            <span
              className={`flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold ${
                isApproved
                  ? "bg-green-600 text-white"
                  : isWrongSelection
                    ? "bg-red-600 text-white"
                    : isSelected
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
              }`}
            >
              {option.label}
            </span>
            <span className="text-pretty break-words flex-1 min-w-0">
              <QuestionMath content={option.text} inline />
            </span>
            {isApproved && (
              <span className="ml-auto text-xs font-medium text-green-600 dark:text-green-400">Correct</span>
            )}
            {isWrongSelection && (
              <span className="ml-auto text-xs font-medium text-red-600 dark:text-red-400">Wrong</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
