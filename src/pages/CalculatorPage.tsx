import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Calculator as CalculatorIcon,
  Check,
  Copy,
  Delete,
  History,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import { useUserStorage } from "@/hooks/useUserStorage";
import {
  CALCULATOR_HISTORY_LIMIT,
  advanceCalculatorHistory,
  createCalculatorHistoryEntry,
  formatCalculatorResult,
  isCalculatorFailure,
  parseCalculatorHistory,
  tryEvaluate,
  type AngleMode,
  type CalculatorHistoryEntry,
} from "@/lib/calculator";
import { cn } from "@/lib/utils";

type ButtonTone = "number" | "operator" | "function" | "action" | "equals";

interface KeypadButton {
  label: string;
  ariaLabel?: string;
  tone?: ButtonTone;
  span?: 2;
  onPress: () => void;
}

/**
 * Key tones speak the app's liquid-glass language: translucent white keys with
 * an inset top highlight, a gold-tinted operator row and one gradient equals
 * key. All colours come from theme tokens, so light and dark stay in parity.
 */
const toneClasses: Record<ButtonTone, string> = {
  number:
    "border-white/50 bg-white/40 text-foreground shadow-[inset_0_1px_0_hsl(0_0%_100%/0.5)] hover:border-primary/50 hover:bg-primary/10 dark:border-white/10 dark:bg-white/[0.06] dark:shadow-none dark:hover:bg-white/[0.1]",
  operator:
    "border-primary/30 bg-primary/15 text-primary shadow-[inset_0_1px_0_hsl(0_0%_100%/0.35)] hover:border-primary/50 hover:bg-primary/25 dark:border-primary/25 dark:bg-primary/15 dark:shadow-none dark:hover:bg-primary/25",
  function:
    "border-white/40 bg-white/25 text-foreground shadow-[inset_0_1px_0_hsl(0_0%_100%/0.4)] hover:border-primary/40 hover:bg-primary/10 dark:border-white/[0.08] dark:bg-white/[0.04] dark:shadow-none dark:hover:bg-white/[0.09]",
  action:
    "border-white/35 bg-white/20 text-muted-foreground hover:border-border hover:text-foreground dark:border-white/[0.07] dark:bg-white/[0.03]",
  equals:
    "border-primary/60 bg-[image:var(--gradient-gold)] text-primary-foreground shadow-[0_10px_22px_-10px_hsl(var(--primary)/0.55),inset_0_1px_0_hsl(0_0%_100%/0.45)] hover:brightness-105",
};

/**
 * Scientific calculator — a real parser-backed tool rather than a keypad
 * mock-up. Results, history, angle mode and memory persist per student and
 * per programme. The UI is keyboard-operable and works at 360 px.
 */
export default function CalculatorPage() {
  const navigate = useNavigate();
  const { programId, isJambWorkspace } = useExamProgram();
  const backTo = isJambWorkspace ? "/jamb" : "/";
  const [expression, setExpression] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [justEvaluated, setJustEvaluated] = useState(false);
  const [lastAnswer, setLastAnswer] = useState(0);
  const [angleMode, setAngleMode] = useState<AngleMode>("deg");
  const [second, setSecond] = useState(false);
  const [memory, setMemory] = useState(0);
  const [copied, setCopied] = useState(false);

  const [history, setHistory] = useUserStorage<CalculatorHistoryEntry[]>(
    `calculator-history:${programId}`,
    [],
    { parse: (raw) => parseCalculatorHistory(JSON.parse(raw)) },
  );

  const preview = useMemo(() => {
    if (!expression.trim() || justEvaluated) return null;
    const outcome = tryEvaluate(expression, { angleMode, ans: lastAnswer });
    if (isCalculatorFailure(outcome)) return null;
    try {
      return formatCalculatorResult(outcome.value);
    } catch {
      return null;
    }
  }, [angleMode, expression, justEvaluated, lastAnswer]);

  const activeValue = useMemo(() => {
    if (justEvaluated) return lastAnswer;
    const outcome = tryEvaluate(expression, { angleMode, ans: lastAnswer });
    return isCalculatorFailure(outcome) ? lastAnswer : outcome.value;
  }, [angleMode, expression, justEvaluated, lastAnswer]);

  const reset = useCallback(() => {
    setExpression("");
    setResult("");
    setError(null);
    setJustEvaluated(false);
    setSecond(false);
  }, []);

  const append = useCallback(
    (token: string, options: { resetOnEvaluate?: boolean } = {}) => {
      setError(null);
      setCopied(false);
      setJustEvaluated(false);
      setExpression((current) => {
        const base = justEvaluated
          ? options.resetOnEvaluate
            ? ""
            : result
          : current;
        const next = `${base}${token}`;
        return next.length > 260 ? next.slice(0, 260) : next;
      });
    },
    [justEvaluated, result],
  );

  const backspace = useCallback(() => {
    setError(null);
    setCopied(false);
    if (justEvaluated) {
      setJustEvaluated(false);
      setExpression(result);
      return;
    }
    setExpression((current) => current.slice(0, -1));
  }, [justEvaluated, result]);

  const toggleSign = useCallback(() => {
    setError(null);
    setJustEvaluated(false);
    setExpression((current) => {
      if (!current) return "-";
      // Wrap the current expression so the sign applies to the whole value.
      if (current.startsWith("-(") && current.endsWith(")")) {
        return current.slice(2, -1);
      }
      return `-(${current})`;
    });
  }, []);

  const evaluate = useCallback(() => {
    if (!expression.trim()) return;
    const outcome = tryEvaluate(expression, { angleMode, ans: lastAnswer });
    if (isCalculatorFailure(outcome)) {
      setError(outcome.error);
      setResult("");
      return;
    }
    try {
      const formatted = formatCalculatorResult(outcome.value);
      setResult(formatted);
      setLastAnswer(outcome.value);
      setError(null);
      setJustEvaluated(true);
      setSecond(false);
      const entry = createCalculatorHistoryEntry(expression, outcome.value);
      setHistory((current) => advanceCalculatorHistory(current, entry).history);
    } catch (formatError) {
      setError(formatError instanceof Error ? formatError.message : "That result is too large to display.");
      setResult("");
    }
  }, [angleMode, expression, lastAnswer, setHistory]);

  const copyResult = useCallback(async () => {
    const value = justEvaluated ? result : preview;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Couldn't copy the result on this device.");
    }
  }, [justEvaluated, preview, result]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && typeof target.closest === "function" && target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const { key } = event;
      if (/^[0-9.]$/.test(key)) {
        event.preventDefault();
        append(key, { resetOnEvaluate: true });
        return;
      }
      if ("+-*/^%!()".includes(key)) {
        event.preventDefault();
        append(key);
        return;
      }
      if (key === "Enter" || key === "=") {
        event.preventDefault();
        evaluate();
        return;
      }
      if (key === "Backspace") {
        event.preventDefault();
        backspace();
        return;
      }
      if (key === "Escape" || key === "Delete") {
        event.preventDefault();
        reset();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [append, backspace, evaluate, reset]);

  const functionKey = (primary: string, secondary: string, primaryToken: string, secondaryToken: string): KeypadButton => ({
    label: second ? secondary : primary,
    tone: "function",
    onPress: () => append(second ? secondaryToken : primaryToken),
  });

  const scientificKeys: KeypadButton[] = [
    {
      label: "2nd",
      tone: second ? "operator" : "action",
      ariaLabel: second ? "Second functions on" : "Show second functions",
      onPress: () => setSecond((value) => !value),
    },
    functionKey("sin", "sin⁻¹", "sin(", "asin("),
    functionKey("cos", "cos⁻¹", "cos(", "acos("),
    functionKey("tan", "tan⁻¹", "tan(", "atan("),
    functionKey("ln", "eˣ", "ln(", "exp("),
    functionKey("log", "10ˣ", "log(", "10^("),
    { label: "x²", tone: "function", onPress: () => append("^2") },
    { label: "xʸ", tone: "function", onPress: () => append("^") },
    { label: "√", tone: "function", onPress: () => append("sqrt(") },
    { label: "(", tone: "function", onPress: () => append("(") },
    { label: ")", tone: "function", onPress: () => append(")") },
    { label: "n!", tone: "function", onPress: () => append("!") },
    { label: "π", tone: "function", onPress: () => append("pi", { resetOnEvaluate: true }) },
    { label: "e", tone: "function", onPress: () => append("e", { resetOnEvaluate: true }) },
    { label: "1/x", tone: "function", onPress: () => append("1/(") },
    { label: "Ans", tone: "function", onPress: () => append("ans", { resetOnEvaluate: true }) },
  ];

  const mainKeys: KeypadButton[] = [
    { label: "AC", tone: "action", ariaLabel: "Clear everything", onPress: reset },
    { label: "⌫", tone: "action", ariaLabel: "Delete last character", onPress: backspace },
    { label: "%", tone: "action", ariaLabel: "Percent", onPress: () => append("%") },
    { label: "÷", tone: "operator", ariaLabel: "Divide", onPress: () => append("/") },
    { label: "7", tone: "number", onPress: () => append("7", { resetOnEvaluate: true }) },
    { label: "8", tone: "number", onPress: () => append("8", { resetOnEvaluate: true }) },
    { label: "9", tone: "number", onPress: () => append("9", { resetOnEvaluate: true }) },
    { label: "×", tone: "operator", ariaLabel: "Multiply", onPress: () => append("*") },
    { label: "4", tone: "number", onPress: () => append("4", { resetOnEvaluate: true }) },
    { label: "5", tone: "number", onPress: () => append("5", { resetOnEvaluate: true }) },
    { label: "6", tone: "number", onPress: () => append("6", { resetOnEvaluate: true }) },
    { label: "−", tone: "operator", ariaLabel: "Subtract", onPress: () => append("-") },
    { label: "1", tone: "number", onPress: () => append("1", { resetOnEvaluate: true }) },
    { label: "2", tone: "number", onPress: () => append("2", { resetOnEvaluate: true }) },
    { label: "3", tone: "number", onPress: () => append("3", { resetOnEvaluate: true }) },
    { label: "+", tone: "operator", ariaLabel: "Add", onPress: () => append("+") },
    { label: "±", tone: "action", ariaLabel: "Change sign", onPress: toggleSign },
    { label: "0", tone: "number", onPress: () => append("0", { resetOnEvaluate: true }) },
    { label: ".", tone: "number", onPress: () => append(".", { resetOnEvaluate: true }) },
    { label: "=", tone: "equals", ariaLabel: "Equals", onPress: evaluate },
  ];

  const memoryKeys: KeypadButton[] = [
    { label: "MC", tone: "action", ariaLabel: "Clear memory", onPress: () => setMemory(0) },
    { label: "MR", tone: "action", ariaLabel: "Recall memory", onPress: () => append(formatCalculatorResult(memory), { resetOnEvaluate: true }) },
    { label: "M+", tone: "action", ariaLabel: "Add result to memory", onPress: () => setMemory((value) => value + activeValue) },
    { label: "M−", tone: "action", ariaLabel: "Subtract result from memory", onPress: () => setMemory((value) => value - activeValue) },
  ];

  const displayExpression = justEvaluated ? result : expression || "0";
  const displaySecondary = justEvaluated
    ? expression
    : error ?? (preview !== null ? `= ${preview}` : " ");

  const renderKey = (key: KeypadButton) => (
    <button
      key={`${key.label}-${key.ariaLabel ?? ""}`}
      type="button"
      onClick={key.onPress}
      aria-label={key.ariaLabel ?? key.label}
      className={cn(
        "flex min-h-[46px] items-center justify-center rounded-xl border text-base font-semibold tabular-nums transition-[background-color,border-color,transform] duration-100 ease-out active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        toneClasses[key.tone ?? "number"],
        key.label === "2nd" && second && "ring-1 ring-primary/40",
      )}
    >
      {key.label}
    </button>
  );

  return (
    <div className="syllabus-glass-page min-h-screen">
      <header className="glass-bar sticky top-0 z-10">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => navigate(backTo)}
            aria-label="Go back"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="glass-chip flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-primary">
              <CalculatorIcon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="heading text-sm font-semibold">Scientific calculator</h1>
              <p className="text-[11px] text-muted-foreground">Work it out, then check your reasoning</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAngleMode((mode) => (mode === "deg" ? "rad" : "deg"))}
            aria-pressed={angleMode === "rad"}
            aria-label={`Angle mode ${angleMode === "deg" ? "degrees" : "radians"}. Tap to switch.`}
            className={cn(
              "rounded-full px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide transition-colors duration-150 ease-out",
              angleMode === "rad"
                ? "border border-primary/40 bg-primary/15 text-primary"
                : "glass-chip text-muted-foreground hover:text-primary",
            )}
          >
            {angleMode}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl px-4 pb-10 pt-5">
        <section className="glass-card chalk-texture overflow-hidden rounded-2xl" aria-label="Calculator display">
          <div className="flex items-center justify-between gap-2 border-b border-white/40 px-4 py-2 text-[10px] font-medium text-muted-foreground dark:border-white/[0.08]">
            <div className="flex items-center gap-2">
              <span className={cn("rounded px-1.5 py-0.5 uppercase tracking-wide", angleMode === "deg" ? "bg-primary/15 text-primary" : "glass-chip")}>
                {angleMode}
              </span>
              {memory !== 0 && <span className="glass-chip rounded px-1.5 py-0.5">M</span>}
              <span>Ans = {formatCalculatorResult(lastAnswer)}</span>
            </div>
            <button
              type="button"
              onClick={() => void copyResult()}
              disabled={!preview && !justEvaluated}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Copy result"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <div className="px-4 pb-4 pt-5 text-right">
            <div
              className="min-h-[2.5rem] overflow-x-auto whitespace-nowrap text-3xl font-semibold tabular-nums tracking-tight sm:text-4xl"
              aria-live="polite"
              aria-atomic="true"
              data-testid="calculator-expression"
            >
              {displayExpression}
            </div>
            <div
              className={cn(
                "mt-1 min-h-[1.25rem] overflow-x-auto whitespace-nowrap text-sm tabular-nums",
                error ? "text-destructive" : "text-muted-foreground",
              )}
              data-testid="calculator-secondary"
              role={error ? "alert" : undefined}
            >
              {displaySecondary}
            </div>
          </div>
        </section>

        <section className="glass-card mt-3 rounded-2xl p-3 sm:p-4" aria-label="Calculator keypad">
          <div className="mb-2 grid grid-cols-4 gap-2">
            {memoryKeys.map(renderKey)}
          </div>
          <div className="mb-3 grid grid-cols-6 gap-1.5 sm:gap-2">
            {scientificKeys.map(renderKey)}
          </div>
          <div className="grid grid-cols-4 gap-2">
            {mainKeys.map(renderKey)}
          </div>
        </section>

        <p className="mt-3 text-center text-[10px] leading-relaxed text-muted-foreground">
          Use your keyboard too: digits, <kbd>+ − × ÷ ^ ( )</kbd>, <kbd>Enter</kbd> to solve,
          <kbd>Backspace</kbd> to delete and <kbd>Esc</kbd> to clear.
        </p>

        <section className="mt-6" aria-labelledby="calculator-history-heading">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="calculator-history-heading" className="flex items-center gap-2 text-sm font-semibold">
              <History className="h-4 w-4 text-primary" />
              Recent calculations
            </h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => setHistory([])}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-destructive"
              >
                <RotateCcw className="h-3 w-3" /> Clear
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <div className="glass-chip rounded-xl px-4 py-5 text-center text-xs text-muted-foreground">
              Your last {CALCULATOR_HISTORY_LIMIT} calculations will appear here.
              <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                {["2^10", "sin(30)", "sqrt(2)", "log(1000)"].map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      setExpression(example);
                      setJustEvaluated(false);
                      setError(null);
                    }}
                    className="rounded-full border border-white/50 bg-white/30 px-2.5 py-1 text-[11px] tabular-nums text-foreground transition-colors duration-150 ease-out hover:border-primary/40 hover:text-primary dark:border-white/10 dark:bg-white/[0.05]"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {history.slice(0, 8).map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setExpression(entry.result);
                      setResult("");
                      setError(null);
                      setJustEvaluated(false);
                      setSecond(false);
                    }}
                    className="glass-chip flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-150 ease-out hover:border-primary/40 hover:bg-primary/10"
                    title="Use this result in a new calculation"
                  >
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{entry.expression}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{entry.result}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="glass-chip mt-5 flex items-start gap-2 rounded-xl p-3 text-[11px] leading-relaxed text-muted-foreground">
          <Delete className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            The calculator is a working tool, not an answer machine. Write the method in your
            notebook too — the exam asks you to show it.
          </span>
        </p>
      </main>
    </div>
  );
}
