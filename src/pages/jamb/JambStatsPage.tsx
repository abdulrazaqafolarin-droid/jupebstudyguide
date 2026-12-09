import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import {
  Award, BookOpen, Brain, Pencil,
  Target, Trophy, Zap,
} from "lucide-react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Line, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { useAuth } from "@/contexts/AuthContext";
import { useJambPracticeProgress } from "@/hooks/useJambPracticeProgress";
import { useJambReviewProgress } from "@/hooks/useJambReviewProgress";
import { supabase } from "@/integrations/supabase/client";
import { getJambActivityStats } from "@/lib/jamb-analytics";
import {
  getJambCbtAnalytics,
  mapJambCbtHistoryPayload,
  type JambCbtAttemptSummary,
} from "@/lib/jamb-cbt-analytics";
import { JAMB_SUBJECT_INFO, type JambSubject } from "@/lib/jamb-config";
import { useJambStudyPreferences } from "@/hooks/useJambStudyPreferences";
import { getJambFocusSubjects } from "@/lib/jamb-study-preferences";
import {
  getStreamQuestionCounts,
  getVisibleJambSubjects,
} from "@/lib/subject-streams";
import { SubjectStreamFilter } from "@/components/subjects/SubjectStreamFilter";
import { useSubjectStream } from "@/hooks/useSubjectStream";
import { StatsOverviewCards } from "@/components/StatsOverviewCards";
import { StatsStreakPanel } from "@/components/StatsStreakPanel";
import { WorkspacePageHeader } from "@/components/WorkspacePageHeader";
import { friendlyErrorMessage } from "@/lib/user-facing-error";
import {
  getJambPublishedQuestionMetadata,
  getJambSubjectSummaries,
  type JambQuestionMetadata,
  type JambSubjectSummary,
} from "@/lib/jamb-question-service";

interface SubjectPerformance {
  subject: JambSubject;
  total: number;
  studied: number;
  mastered: number;
  due: number;
  label: string;
}

function formatScoreDate(value: string) {
  const date = new Date(value + "T00:00:00");
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function JambStatsPage() {
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { savedAnswers, isReady: answersReady } = useJambPracticeProgress();
  const {
    progress: reviewProgress,
    getStats: getRevisionStats,
    isReady: reviewReady,
  } = useJambReviewProgress();
  const { preferences, isReady: preferencesReady } = useJambStudyPreferences();
  const { stream, setStream } = useSubjectStream();
  const [showAllSubjects, setShowAllSubjects] = useState(false);

  const [subjectSummaries, setSubjectSummaries] = useState<JambSubjectSummary[]>([]);
  const [publishedMetadata, setPublishedMetadata] = useState<JambQuestionMetadata[]>([]);
  const [loadingBank, setLoadingBank] = useState(true);
  const [bankError, setBankError] = useState<string | null>(null);
  const [cbtHistory, setCbtHistory] = useState<JambCbtAttemptSummary[]>([]);
  const [cbtHistoryOwnerId, setCbtHistoryOwnerId] = useState<string | null>(null);
  const [cbtHistorySupported, setCbtHistorySupported] = useState<boolean | null>(null);
  const [loadingCbtHistory, setLoadingCbtHistory] = useState(true);

  useEffect(() => {
    let active = true;
    setLoadingBank(true);
    Promise.all([
      getJambSubjectSummaries(),
      getJambPublishedQuestionMetadata(),
    ])
      .then(([summaries, metadata]) => {
        if (!active) return;
        setSubjectSummaries(summaries);
        setPublishedMetadata(metadata);
        setBankError(null);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setBankError(friendlyErrorMessage(reason, "Could not load JAMB question statistics. Please try again."));
      })
      .finally(() => { if (active) setLoadingBank(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!answersReady || !user?.id) {
      setCbtHistory([]);
      setCbtHistoryOwnerId(null);
      setCbtHistorySupported(null);
      setLoadingCbtHistory(false);
      return;
    }

    const ownerId = user.id;
    let active = true;
    setCbtHistory([]);
    setCbtHistoryOwnerId(null);
    setCbtHistorySupported(null);
    setLoadingCbtHistory(true);

    supabase.functions.invoke("exam-attempts", {
      body: { action: "history", exam_program_id: "jamb" },
    })
      .then(({ data, error: invokeError }) => {
        if (invokeError) throw invokeError;
        if (!active) return;
        setCbtHistory(mapJambCbtHistoryPayload(data?.history));
        setCbtHistoryOwnerId(ownerId);
        setCbtHistorySupported(true);
      })
      .catch(() => {
        if (!active) return;
        setCbtHistory([]);
        setCbtHistoryOwnerId(ownerId);
        setCbtHistorySupported(false);
      })
      .finally(() => { if (active) setLoadingCbtHistory(false); });

    return () => { active = false; };
  }, [answersReady, user?.id]);

  const focusSubjects = useMemo(() => getJambFocusSubjects(preferences), [preferences]);
  const hasFocus = preferencesReady && focusSubjects.length > 0;
  const viewMode: "focus" | "all" = hasFocus && !showAllSubjects ? "focus" : "all";
  const visibleSubjects = useMemo(
    () => (viewMode === "focus" ? focusSubjects : getVisibleJambSubjects(stream)),
    [viewMode, focusSubjects, stream],
  );
  const visibleSubjectSet = useMemo(() => new Set<JambSubject>(visibleSubjects), [visibleSubjects]);
  const streamQuestionCounts = useMemo(() => {
    const counts: Partial<Record<JambSubject, number>> = {};
    for (const row of subjectSummaries) counts[row.subject] = row.count;
    return getStreamQuestionCounts(counts);
  }, [subjectSummaries]);

  const activity = useMemo(() => getJambActivityStats(savedAnswers), [savedAnswers]);
  const allQuestionIds = useMemo(
    () => publishedMetadata
      .filter((question) => visibleSubjectSet.has(question.subject))
      .map((question) => question.id),
    [publishedMetadata, visibleSubjectSet],
  );
  const publishedQuestionCount = useMemo(
    () => subjectSummaries
      .filter((row) => visibleSubjectSet.has(row.subject))
      .reduce((total, row) => total + row.count, 0),
    [subjectSummaries, visibleSubjectSet],
  );
  const revisionStats = getRevisionStats(allQuestionIds);
  const studiedQuestionCount = allQuestionIds.filter((id) => Boolean(savedAnswers[id])).length;
  const studiedPercentage = publishedQuestionCount > 0
    ? Math.min(100, Math.round((studiedQuestionCount / publishedQuestionCount) * 100))
    : 0;
  const masteredPercentage = publishedQuestionCount > 0
    ? Math.min(100, Math.round((revisionStats.mastered / publishedQuestionCount) * 100))
    : 0;

  const subjectRows: SubjectPerformance[] = useMemo(() => visibleSubjects.map((subject) => {
    const questionIds = publishedMetadata
      .filter((question) => question.subject === subject)
      .map((question) => question.id);
    const revision = getRevisionStats(questionIds);
    return {
      subject,
      total: subjectSummaries.find((row) => row.subject === subject)?.count ?? questionIds.length,
      studied: questionIds.filter((id) => Boolean(savedAnswers[id])).length,
      mastered: revision.mastered,
      due: revision.due,
      label: JAMB_SUBJECT_INFO[subject].label,
    };
  }), [visibleSubjects, publishedMetadata, subjectSummaries, savedAnswers, reviewProgress, getRevisionStats]);

  // The bar chart stays readable; in the all-subjects view it shows the eight
  // most active subjects, while every subject still appears in the cards below.
  const chartRows = useMemo(
    () => [...subjectRows]
      .sort((left, right) => (right.studied + right.mastered) - (left.studied + left.mastered))
      .slice(0, 8),
    [subjectRows],
  );
  const chartTruncated = subjectRows.length > chartRows.length;

  const cbtHistoryForUser = useMemo(
    () => cbtHistoryOwnerId === (user?.id ?? null) ? cbtHistory : [],
    [cbtHistoryOwnerId, cbtHistory, user?.id],
  );
  const cbtHistorySupportedForUser = cbtHistoryOwnerId === (user?.id ?? null) ? cbtHistorySupported : null;
  const cbtHistoryLoadingForUser = loadingCbtHistory || Boolean(user?.id && cbtHistoryOwnerId !== user.id);
  const scopedCbtHistory = useMemo(
    () => viewMode === "focus"
      ? cbtHistoryForUser.filter((attempt) => visibleSubjectSet.has(attempt.subject as JambSubject))
      : cbtHistoryForUser,
    [cbtHistoryForUser, viewMode, visibleSubjectSet],
  );
  const cbtAnalytics = useMemo(() => getJambCbtAnalytics(scopedCbtHistory), [scopedCbtHistory]);
  const weeklyCbtScores = useMemo(() => {
    const today = new Date();
    const currentWeek = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    currentWeek.setDate(currentWeek.getDate() - currentWeek.getDay());
    const weeks: Array<{ week: string; averageScore: number | null; count: number }> = [];
    for (let index = 11; index >= 0; index -= 1) {
      const start = new Date(currentWeek);
      start.setDate(currentWeek.getDate() - index * 7);
      const week = start.getFullYear() + "-" +
        String(start.getMonth() + 1).padStart(2, "0") + "-" +
        String(start.getDate()).padStart(2, "0");
      const scores = scopedCbtHistory.flatMap((attempt) => {
        const timestamp = attempt.submittedAt ?? attempt.startedAt;
        const date = new Date(timestamp);
        if (!Number.isFinite(date.getTime())) return [];
        const attemptWeek = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        attemptWeek.setDate(attemptWeek.getDate() - attemptWeek.getDay());
        const attemptKey = attemptWeek.getFullYear() + "-" +
          String(attemptWeek.getMonth() + 1).padStart(2, "0") + "-" +
          String(attemptWeek.getDate()).padStart(2, "0");
        return attemptKey === week && typeof attempt.score === "number" &&
          Number.isFinite(attempt.score) && attempt.score >= 0 && attempt.score <= 100
          ? [attempt.score]
          : [];
      });
      weeks.push({
        week,
        averageScore: scores.length
          ? Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 10) / 10
          : null,
        count: scores.length,
      });
    }
    return weeks;
  }, [scopedCbtHistory]);
  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-muted/20">
      <WorkspacePageHeader title="Study Stats" onBack={() => navigate(-1)} backLabel="Go back" subtitle="Your JAMB learning analytics" compact />

      <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
        {bankError && (
          <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-muted-foreground">
            {bankError} Your saved JAMB activity remains available where loaded.
          </div>
        )}

        {/* Study scope: onboarding focus first, stream-filtered catalogue as the escape hatch. */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">Your study scope</h2>
              <p className="text-[11px] text-muted-foreground">
                {viewMode === "focus"
                  ? "Showing the subjects you chose during onboarding."
                  : "Showing every subject in the selected stream."}
              </p>
            </div>
            {hasFocus && (
              <button
                type="button"
                onClick={() => setShowAllSubjects((value) => !value)}
                aria-pressed={viewMode === "all"}
                className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                {viewMode === "focus" ? "All subjects" : "My subjects"}
              </button>
            )}
          </div>
          {viewMode === "focus" ? (
            <div className="stream-glass-dock rounded-2xl p-3.5">
              <div className="flex flex-wrap gap-1.5">
                {visibleSubjects.map((subject) => (
                  <span
                    key={subject}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/50 bg-white/40 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-sm dark:border-white/10 dark:bg-white/5"
                  >
                    <span aria-hidden="true">{JAMB_SUBJECT_INFO[subject].icon}</span>
                    {JAMB_SUBJECT_INFO[subject].label}
                    {JAMB_SUBJECT_INFO[subject].compulsory && (
                      <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-semibold text-primary">
                        Compulsory
                      </span>
                    )}
                  </span>
                ))}
              </div>
              <Link
                to="/jamb/onboarding"
                className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-primary transition-colors hover:text-primary/80"
              >
                <Pencil className="h-3 w-3" /> Edit focus subjects
              </Link>
            </div>
          ) : (
            <SubjectStreamFilter
              value={stream}
              onChange={setStream}
              counts={loadingBank ? undefined : streamQuestionCounts}
              countLabel="questions"
            />
          )}
        </section>

        <StatsOverviewCards
          items={[
            { label: viewMode === "focus" ? "Questions in Focus" : "Total Questions", value: loadingBank ? "—" : publishedQuestionCount.toLocaleString(), sub: viewMode === "focus" && !loadingBank ? `${visibleSubjects.length} subjects` : undefined, icon: BookOpen, color: "text-blue-500" },
            { label: "Studied", value: answersReady && !loadingBank ? studiedPercentage + "%" : "—", sub: answersReady && !loadingBank ? studiedQuestionCount + "/" + publishedQuestionCount : undefined, icon: Brain, color: "text-emerald-500" },
            { label: "Mastered", value: reviewReady && !loadingBank ? masteredPercentage + "%" : "—", sub: reviewReady && !loadingBank ? revisionStats.mastered + "/" + publishedQuestionCount : undefined, icon: Target, color: "text-violet-500" },
            { label: "Due Today", value: reviewReady && !loadingBank ? revisionStats.due.toLocaleString() : "—", icon: Zap, color: revisionStats.due > 0 ? "text-amber-500" : "text-muted-foreground" },
          ]}
        />

        <StatsStreakPanel
          currentStreak={activity.currentStreak}
          longestStreak={activity.longestStreak}
          totalDaysStudied={activity.totalDaysStudied}
          questionsAnswered={activity.answerCount}
          hasStudiedToday={activity.hasStudiedToday}
          ready={answersReady}
        />

        {/* Same score-card layout as JUPEB, using only this user's JAMB CBT results. */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: reduceMotion ? 0 : 0.1 }}
          className="bg-card rounded-2xl border p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-500" />
              Average CBT Score
            </h2>
            <span className="text-2xl font-bold text-amber-500 tabular-nums">
              {cbtHistoryLoadingForUser ? "—" : cbtAnalytics.averageScore === null ? "—" : cbtAnalytics.averageScore + "%"}
            </span>
          </div>
          {cbtHistoryLoadingForUser ? (
            <p className="text-xs text-muted-foreground text-center py-4">Loading your JAMB score history…</p>
          ) : cbtHistorySupportedForUser === false ? (
            <p className="text-xs text-muted-foreground text-center py-4">
              Your JAMB CBT score history could not be loaded. Check your connection and reopen this page.
            </p>
          ) : cbtAnalytics.scoredAttemptCount > 0 ? (
            <div className="h-40">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={weeklyCbtScores}>
                  <defs>
                    <linearGradient id="jambCbtScoreGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.3} />
                      <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="week" tickFormatter={formatScoreDate} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip
                    contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "8px", fontSize: "12px" }}
                    labelFormatter={formatScoreDate}
                    formatter={(value: number | null) => [value === null ? "No graded attempt" : value + "%", "Average score"]}
                  />
                  <Area type="monotone" dataKey="averageScore" stroke="hsl(var(--primary))" fill="url(#jambCbtScoreGradient)" strokeWidth={2} connectNulls />
                  <Line type="monotone" dataKey="averageScore" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground text-center py-4">
              {cbtHistoryForUser.length > 0 && scopedCbtHistory.length === 0
                ? "No timed CBT attempts in your focus subjects yet. Use All subjects to see every attempt."
                : "Complete a JAMB timed practice session to start building your score history."}
            </p>
          )}
        </motion.div>

        {/* Performance by subject */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: reduceMotion ? 0 : 0.15 }}
          className="bg-card rounded-2xl border p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Brain className="w-4 h-4 text-primary" /> Performance by Subject
          </h2>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartRows.map((row) => ({ label: row.label, studied: row.studied, mastered: row.mastered }))}
                barGap={4}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "8px", fontSize: "12px" }} />
                <Bar dataKey="studied" name="Studied" radius={[4, 4, 0, 0]} fill="hsl(var(--primary))" maxBarSize={32} />
                <Bar dataKey="mastered" name="Mastered" radius={[4, 4, 0, 0]} fill="hsl(var(--accent))" maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center justify-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-primary" /> Studied</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-accent" /> Mastered</span>
          </div>
          {chartTruncated && (
            <p className="text-center text-[10px] text-muted-foreground">
              Chart shows your eight most active subjects. Every subject appears in the cards below.
            </p>
          )}
        </motion.div>

        {/* Subject detail cards */}
        <div className="grid grid-cols-2 gap-3">
          {subjectRows.map((row, index) => {
            const info = JAMB_SUBJECT_INFO[row.subject];
            const percent = row.total > 0 ? Math.round((row.mastered / row.total) * 100) : 0;
            return (
              <motion.div
                key={row.subject}
                initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reduceMotion ? 0 : 0.17 + index * 0.03 }}
                className="bg-card rounded-2xl border p-4 space-y-2"
              >
                <div className="flex items-center gap-2">
                  <span className="text-lg">{info.icon}</span>
                  <span className="text-sm font-semibold">{info.label}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{row.studied}/{row.total} studied</span>
                  <span className="font-medium text-foreground">{percent}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                  <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: percent + "%" }} />
                </div>
                <p className="text-[10px] text-muted-foreground">{row.mastered} mastered · {row.due} due</p>
              </motion.div>
            );
          })}
        </div>

        <div className="rounded-xl border border-border/50 bg-card p-4 flex items-start gap-3">
          <Award className="w-4 h-4 mt-0.5 text-primary" />
          <div>
            <p className="text-xs font-semibold">About your JAMB stats</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Practice activity, spaced-repetition mastery and timed CBT scores are measured separately. Only server-approved answer keys can grade a question or contribute to a CBT score.
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              {viewMode === "focus"
                ? "These figures cover your onboarding focus subjects. Switch to All subjects to see the full 25-subject bank."
                : hasFocus
                  ? "These figures cover the selected stream. Switch to My subjects to focus on your onboarding choices."
                  : "These figures cover the selected stream. Choose focus subjects in onboarding to personalise this page."}
            </p>
            {publishedQuestionCount === 0 && !loadingBank && (
              <p className="mt-1 text-[11px] text-muted-foreground">The JAMB bank has no published questions yet. Statistics will fill in as reviewed questions are approved and published.</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link to="/jamb/past-questions" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">
            Continue practice
          </Link>
          <Link to="/jamb/cbt/setup" className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold hover:bg-accent">
            Timed CBT
          </Link>
        </div>
      </main>
    </div>
  );
}
