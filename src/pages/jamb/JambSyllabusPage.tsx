import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  BookOpen, BarChart3, ChevronDown, CircleCheck, CircleDashed,
  ExternalLink, GraduationCap, Loader2, PlayCircle, RefreshCw,
  Search, ShieldCheck, Sparkles,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { WorkspacePageHeader } from "@/components/WorkspacePageHeader";
import { useJambSyllabusProgress } from "@/hooks/useJambSyllabusProgress";
import type { JambSyllabusTopicState } from "@/lib/jamb-syllabus-progress";
import {
  loadJambSyllabusCatalogue,
  type JambSyllabusCatalogue,
  type JambSyllabusSubject,
} from "@/lib/jamb-syllabus-service";
import { JAMB_SUBJECT_TONE_CLASSES, getJambSubjectInfo } from "@/lib/jamb-config";
import { getVisibleJambSubjects } from "@/lib/subject-streams";
import { SubjectStreamFilter } from "@/components/subjects/SubjectStreamFilter";
import { useSubjectStream } from "@/hooks/useSubjectStream";
import { cn } from "@/lib/utils";
import { friendlyErrorMessage } from "@/lib/user-facing-error";

const STATUS_LABEL: Record<JambSyllabusTopicState, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
};

const STATUS_STYLE: Record<JambSyllabusTopicState, string> = {
  not_started: "bg-secondary text-muted-foreground border-border/50",
  in_progress: "bg-primary/10 text-primary border-primary/20",
  completed: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
};

const stagger = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.03 } },
};
const itemAnim = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0 },
};

function matchesQuery(subject: JambSyllabusSubject, query: string): boolean {
  if (!query) return true;
  if (subject.label.toLowerCase().includes(query)) return true;
  if (subject.description.toLowerCase().includes(query)) return true;
  if (subject.generalObjectives.some((objective) => objective.toLowerCase().includes(query))) return true;
  return subject.sections.some((section) =>
    section.title.toLowerCase().includes(query) ||
    section.objectives.some((objective) => objective.toLowerCase().includes(query)) ||
    section.topics.some((topic) =>
      topic.title.toLowerCase().includes(query) ||
      topic.content.toLowerCase().includes(query) ||
      topic.objectives.some((objective) => objective.toLowerCase().includes(query)),
    ),
  );
}

export default function JambSyllabusPage() {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const { stream, setStream } = useSubjectStream();
  const [catalogue, setCatalogue] = useState<JambSyllabusCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedSubject, setExpandedSubject] = useState<string | null>(null);
  const [expandedTopics, setExpandedTopics] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const { setTopicState, getTopicState, getSummary, isReady } = useJambSyllabusProgress();

  const load = () => {
    setLoading(true);
    setLoadError(null);
    loadJambSyllabusCatalogue(true)
      .then((data) => setCatalogue(data))
      .catch((reason: unknown) => {
        setLoadError(friendlyErrorMessage(reason, "Could not load the verified JAMB syllabus. Please try again."));
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadJambSyllabusCatalogue()
      .then((data) => { if (active) setCatalogue(data); })
      .catch((reason: unknown) => {
        if (active) setLoadError(friendlyErrorMessage(reason, "Could not load the verified JAMB syllabus. Please try again."));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const subjects = catalogue?.subjects ?? [];
  const allTopicIds = useMemo(
    () => subjects.flatMap((subject) =>
      subject.sections.flatMap((section) => section.topics.map((topic) => topic.id)),
    ),
    [subjects],
  );
  const overall = getSummary(allTopicIds);
  const query = search.trim().toLowerCase();
  const filteredSubjects = useMemo(
    () => subjects.filter((subject) => matchesQuery(subject, query)),
    [subjects, query],
  );
  const visibleSubjects = useMemo(() => {
    if (stream === "all") return filteredSubjects;
    const allowed = new Set<string>(getVisibleJambSubjects(stream));
    return filteredSubjects.filter((subject) => allowed.has(subject.id));
  }, [filteredSubjects, stream]);

  const toggleTopic = (id: string) => {
    setExpandedTopics((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const cycleTopicState = (id: string) => {
    const current = getTopicState(id);
    const next: JambSyllabusTopicState =
      current === "not_started" ? "in_progress" :
        current === "in_progress" ? "completed" : "not_started";
    setTopicState(id, next);
  };

  return (
    <div className="min-h-screen bg-background">
      <WorkspacePageHeader
        title="JAMB Syllabus"
        subtitle={loading ? "Loading verified syllabus…" : `${overall.completed}/${overall.total} topics complete · ${overall.percentage}%`}
        onBack={() => navigate(-1)}
        backLabel="Go back"
        icon={GraduationCap}
        compact
        animated
        wide
        rightContent={
          <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-primary/20 text-xs font-bold tabular-nums text-primary">
            {overall.percentage}%
          </div>
        }
        footerContent={
          <div className="h-1 bg-secondary/70">
            <div className="h-full bg-primary transition-all duration-500" style={{ width: overall.percentage + "%" }} />
          </div>
        }
      />

      <motion.main
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: reduce ? 0 : 0.1 }}
        className="mx-auto max-w-4xl space-y-6 px-4 py-6"
      >
        <motion.section
          variants={itemAnim}
          initial={reduce ? false : "hidden"}
          animate="show"
          className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4"
        >
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xs font-semibold">Verified JAMB syllabus</h2>
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {catalogue?.version ? `UTME ${catalogue.version.examYear} · v${catalogue.version.version}` : "Published"}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {subjects.length} subjects · {allTopicIds.length} topics. This is the same verified catalogue the AI tutor uses for
                JAMB answers, so syllabus guidance and past-question practice stay in sync.
              </p>
              <a
                href="https://ibass.jamb.gov.ng/e-syllabus"
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                Check the official JAMB IBASS syllabus <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </motion.section>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search subjects, topics or objectives…"
            className="border-border/50 bg-secondary/30 pl-9"
            aria-label="Search the JAMB syllabus"
          />
        </div>

        <SubjectStreamFilter value={stream} onChange={setStream} />

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading the verified syllabus…
          </div>
        ) : loadError ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-center">
            <p className="text-sm font-medium">The syllabus could not be loaded.</p>
            <p className="mt-1 text-xs text-muted-foreground">{loadError}</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={load}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Try again
            </Button>
          </div>
        ) : subjects.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center">
            <BookOpen className="mx-auto mb-2 h-9 w-9 opacity-30" />
            <p className="text-sm font-medium">No published syllabus yet</p>
            <p className="mt-1 text-xs text-muted-foreground">The verified JAMB catalogue has not been published to this workspace.</p>
          </div>
        ) : visibleSubjects.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center">
            <Search className="mx-auto mb-2 h-9 w-9 opacity-30" />
            <p className="text-sm font-medium">No subjects match this view</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Try another stream or clear your search.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => { setStream("all"); setSearch(""); }}
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <motion.div variants={stagger} initial={reduce ? false : "hidden"} animate="show" className="space-y-4">
            {visibleSubjects.map((subject) => {
              const tone = JAMB_SUBJECT_TONE_CLASSES[getJambSubjectInfo(subject.id).tone];
              const topicIds = subject.sections.flatMap((section) => section.topics.map((topic) => topic.id));
              const summary = getSummary(topicIds);
              const isExpanded = expandedSubject === subject.id;

              return (
                <motion.div key={subject.id} variants={itemAnim} className="relative">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedSubject(isExpanded ? null : subject.id)}
                    className={cn(
                      "w-full rounded-xl border p-4 text-left transition-all hover:shadow-sm",
                      isExpanded ? cn(tone.border, tone.hoverBackground, "shadow-sm") : "border-border/50 bg-card hover:border-border",
                    )}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-2xl", tone.iconBackground)} aria-hidden="true">
                          {subject.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-semibold">{subject.label}</h2>
                            {subject.compulsory && (
                              <span className="rounded-full border border-primary/20 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                Compulsory
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {subject.topicCount} topics · {subject.description}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="hidden text-xs tabular-nums text-muted-foreground sm:inline">
                          {summary.completed}/{summary.total} complete
                        </span>
                        <motion.div animate={{ rotate: isExpanded ? 180 : 0 }} transition={{ duration: reduce ? 0 : 0.2 }}>
                          <ChevronDown className="h-5 w-5 text-muted-foreground" />
                        </motion.div>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                        <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: summary.percentage + "%" }} />
                      </div>
                      <span className="text-[10px] tabular-nums text-muted-foreground">{summary.percentage}%</span>
                    </div>
                  </button>

                  <AnimatePresence>
                    {isExpanded && (
                      <motion.div
                        initial={reduce ? false : { height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: reduce ? 0 : 0.25, ease: [0.23, 1, 0.32, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="mt-2 space-y-4 pl-4">
                          {subject.generalObjectives.length > 0 && (
                            <div className="rounded-xl border border-border/50 bg-card p-4">
                              <div className="mb-2 flex items-center gap-2">
                                <BookOpen className="h-4 w-4 text-primary" />
                                <h3 className="text-xs font-semibold">General objectives</h3>
                              </div>
                              <ul className="space-y-1.5">
                                {subject.generalObjectives.map((objective) => (
                                  <li key={objective} className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
                                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                                    {objective}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {subject.sections.map((section) => (
                            <div key={section.id} className="space-y-2">
                              <h3 className="border-b border-border/50 pb-2 text-sm font-semibold">{section.title}</h3>
                              {section.topics.map((topic, index) => {
                                const state = getTopicState(topic.id);
                                const topicOpen = expandedTopics.has(topic.id);
                                return (
                                  <motion.div
                                    key={topic.id}
                                    initial={reduce ? false : { opacity: 0, x: -10 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    transition={{ delay: reduce ? 0 : Math.min(index * 0.02, 0.2) }}
                                    className={cn(
                                      "rounded-xl border transition-all",
                                      topicOpen ? "border-border/80 bg-secondary/20" : "border-border/30 bg-card/50 hover:bg-secondary/10",
                                    )}
                                  >
                                    <button
                                      type="button"
                                      aria-expanded={topicOpen}
                                      onClick={() => toggleTopic(topic.id)}
                                      className="flex w-full items-center justify-between gap-3 p-3.5 text-left"
                                    >
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="text-sm font-medium">
                                            {topic.number ? `${topic.number} ` : ""}{topic.title}
                                          </span>
                                          <span className={cn("rounded-full border px-1.5 py-0.5 text-[10px] font-medium", STATUS_STYLE[state])}>
                                            {STATUS_LABEL[state]}
                                          </span>
                                        </div>
                                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                                          {topic.outline[0] || "Open for the full topic outline"}
                                        </p>
                                      </div>
                                      <div className="flex shrink-0 items-center gap-2">
                                        <span className="hidden items-center gap-1 text-[10px] text-muted-foreground sm:inline-flex">
                                          {state === "completed" ? <CircleCheck className="h-3 w-3 text-emerald-500" /> :
                                            state === "in_progress" ? <PlayCircle className="h-3 w-3 text-primary" /> :
                                              <CircleDashed className="h-3 w-3" />}
                                          {topic.objectives.length} objectives
                                        </span>
                                        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform duration-200", topicOpen && "rotate-180")} />
                                      </div>
                                    </button>

                                    <AnimatePresence>
                                      {topicOpen && (
                                        <motion.div
                                          initial={reduce ? false : { height: 0, opacity: 0 }}
                                          animate={{ height: "auto", opacity: 1 }}
                                          exit={{ height: 0, opacity: 0 }}
                                          transition={{ duration: reduce ? 0 : 0.2 }}
                                          className="overflow-hidden"
                                        >
                                          <div className="space-y-3 px-3.5 pb-3.5">
                                            {topic.outline.length > 0 && (
                                              <div>
                                                <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                                  <BarChart3 className="h-3 w-3" /> Topics / contents
                                                </p>
                                                <ul className="space-y-1">
                                                  {topic.outline.map((line) => (
                                                    <li key={line} className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
                                                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                                                      {line}
                                                    </li>
                                                  ))}
                                                </ul>
                                              </div>
                                            )}
                                            {topic.objectives.length > 0 && (
                                              <div>
                                                <p className="mb-1.5 text-xs font-medium text-muted-foreground">Candidates should be able to:</p>
                                                <ul className="space-y-1.5">
                                                  {topic.objectives.map((objective) => (
                                                    <li key={objective} className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
                                                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                                                      {objective}
                                                    </li>
                                                  ))}
                                                </ul>
                                              </div>
                                            )}
                                            <div className="flex flex-wrap gap-2">
                                              <Button
                                                size="sm"
                                                variant={state === "completed" ? "outline" : "default"}
                                                onClick={() => cycleTopicState(topic.id)}
                                                disabled={!isReady}
                                              >
                                                {state === "not_started" ? "Start topic" : state === "in_progress" ? "Mark complete" : "Reopen topic"}
                                              </Button>
                                              <Button asChild size="sm" variant="outline">
                                                <Link to={"/jamb/ai?subject=" + subject.id + "&topic=" + encodeURIComponent(topic.title)}>
                                                  <Sparkles className="mr-1.5 h-3.5 w-3.5" /> Study this topic with AI
                                                </Link>
                                              </Button>
                                              <Button asChild size="sm" variant="ghost">
                                                <Link to={"/jamb/past-questions?subject=" + subject.id}>
                                                  <BookOpen className="mr-1.5 h-3.5 w-3.5" /> Practice questions
                                                </Link>
                                              </Button>
                                            </div>
                                            {topic.sourceRef && (
                                              <p className="text-[10px] text-muted-foreground">Source: {topic.sourceRef}</p>
                                            )}
                                          </div>
                                        </motion.div>
                                      )}
                                    </AnimatePresence>
                                  </motion.div>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}

            {filteredSubjects.length === 0 && (
              <div className="py-12 text-center text-muted-foreground">
                <BookOpen className="mx-auto mb-2 h-10 w-10 opacity-30" />
                <p className="text-sm">No subjects match "{search}"</p>
              </div>
            )}
          </motion.div>
        )}
      </motion.main>
    </div>
  );
}
