import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getAllStudyQuestions, initDataLayer, subscribe } from "@/data/study-questions";
import { toQuestions } from "@/lib/question-adapter";
import { useCustomQuestions } from "@/hooks/useCustomQuestions";
import { DueReview } from "@/components/DueReview";

/**
 * Deep-linkable JUPEB spaced-repetition queue. The dashboard's "Due Today"
 * tile and Kito both link here, so this route must be able to load the bank on
 * its own rather than depending on the home screen having mounted first.
 */
export default function ReviewPage() {
  const navigate = useNavigate();
  const { customQuestions } = useCustomQuestions();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    initDataLayer("idle");
    return subscribe(() => setTick((value) => value + 1));
  }, []);

  const questions = useMemo(() => {
    void tick;
    return [...toQuestions(getAllStudyQuestions()), ...customQuestions];
  }, [customQuestions, tick]);

  return <DueReview questions={questions} onBack={() => navigate("/")} />;
}
