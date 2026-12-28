import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BookOpen, CheckCircle, GraduationCap, Plus, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useStudyChat } from "@/hooks/useStudyChat";
import { HistorySidebar } from "@/components/study-chat/HistorySidebar";
import { ThreadView } from "@/components/study-chat/ThreadView";
import { Composer } from "@/components/study-chat/Composer";
import { StudyChatShell } from "@/components/study-chat/StudyChatShell";
import { getJambPublishedQuestionById } from "@/lib/jamb-question-service";
import { JAMB_QUESTION_BANK_SUBJECTS, JAMB_SUBJECT_INFO } from "@/lib/jamb-config";
import { getJambSyllabusSubject, getJambSyllabusTopic, JAMB_SYLLABUS_REVIEW_NOTICE } from "@/lib/jamb-syllabus";
import { findLatestSubjectChat, findLatestTopicChat, type StudyChatMeta } from "@/lib/study-chat";
import {
  JAMB_SYLLABUS_TEACHING_PROMPT,
  JAMB_TUTOR_PROMPT,
  JAMB_TUTOR_STARTERS,
} from "@/lib/jamb-prompts";
import { toast } from "sonner";
import { friendlyErrorMessage } from "@/lib/user-facing-error";

function isJambSubject(value: string | null): value is (typeof JAMB_QUESTION_BANK_SUBJECTS)[number] {
  return Boolean(value && JAMB_QUESTION_BANK_SUBJECTS.includes(value as (typeof JAMB_QUESTION_BANK_SUBJECTS)[number]));
}

/** Everything the planner already knows about today's lesson, handed to the tutor. */
export interface JambTeachingContext {
  subjectLabel?: string;
  day?: number;
  topicTitle?: string;
  description?: string;
  subtopics?: string[];
  learningObjectives?: string[];
  difficulty?: string;
}

interface JambAITutorPageProps {
  embeddedSubject?: string;
  embeddedTopicId?: string;
  embeddedDay?: number;
  embeddedTeachingContext?: JambTeachingContext;
  onClose?: () => void;
  onComplete?: () => void;
}

function teachingSessionBlock(context: JambTeachingContext): string {
  const objectives = context.learningObjectives?.length
    ? context.learningObjectives.map((objective, index) => `${index + 1}. ${objective}`).join("\n")
    : "N/A";
  return `--- Current Teaching Session ---
Subject: ${context.subjectLabel ?? "JAMB subject"}
Day: ${context.day ?? 1} of 30
Topic: ${context.topicTitle ?? "Today's syllabus topic"}
Description: ${context.description ?? "N/A"}
Subtopics to Cover: ${context.subtopics?.join(", ") || "N/A"}
Difficulty Level: ${context.difficulty ?? "UTME"}
Learning Objectives for Today:
${objectives}

Begin teaching this topic step by step. Start with fundamentals and build up to UTME depth. Check understanding frequently.`;
}

export default function JambAITutorPage({
  embeddedSubject,
  embeddedTopicId,
  embeddedDay,
  embeddedTeachingContext,
  onClose,
  onComplete,
}: JambAITutorPageProps) {
  const [searchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const requestedSubject = (embeddedSubject ?? searchParams.get("subject"))?.toLowerCase() ?? null;
  const subject = isJambSubject(requestedSubject) ? requestedSubject : undefined;
  const syllabusSubject = requestedSubject ? getJambSyllabusSubject(requestedSubject) : undefined;
  const requestedTopicId = embeddedTopicId ?? searchParams.get("topic");
  const syllabusTopic = requestedSubject && requestedTopicId
    ? getJambSyllabusTopic(requestedSubject, requestedTopicId)
    : undefined;
  // The 25-subject catalogue is database-backed, so links from it pass the
  // topic title rather than an id from the legacy five-subject file.
  const requestedTopicTitle = requestedTopicId && !syllabusTopic ? requestedTopicId : null;
  const questionId = searchParams.get("questionId");
  const tutorSubjectValue = subject ?? (syllabusSubject ? syllabusSubject.id : undefined);
  // The reviewed five-subject file exposes real ids; the DB-backed 25-subject
  // catalogue passes the topic title. Both identify a durable topic thread.
  const tutorTopicId = syllabusTopic?.id ?? requestedTopicTitle ?? undefined;
  const tutorTopicTitle = syllabusTopic?.title ?? requestedTopicTitle ?? undefined;

  const [questionContext, setQuestionContext] = useState("");
  const [questionContextTitle, setQuestionContextTitle] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [input, setInput] = useState("");
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [showTextbooks, setShowTextbooks] = useState(searchParams.get("textbooks") === "1");
  const openedTargetChatKeyRef = useRef<string | null>(null);
  const autoTeachChatIdRef = useRef<string | null>(null);

  // Embedded sessions are lessons, not general chat: use the same teaching
  // contract as the JUPEB 30-day planner, adapted to JAMB/UTME.
  const lessonMode = Boolean(onClose || embeddedDay || embeddedTeachingContext);
  const tutorSystemPrompt = lessonMode
    ? `${JAMB_TUTOR_PROMPT}\n\n${JAMB_SYLLABUS_TEACHING_PROMPT}`
    : JAMB_TUTOR_PROMPT;

  const extraSystemContext = useCallback((chat: StudyChatMeta | null) => {
    const parts: string[] = [];
    if (embeddedTeachingContext || (lessonMode && syllabusTopic)) {
      const context: JambTeachingContext = embeddedTeachingContext ?? {
        subjectLabel: subject ? JAMB_SUBJECT_INFO[subject].label : requestedSubject ?? undefined,
        day: embeddedDay,
        topicTitle: syllabusTopic?.title,
        description: syllabusTopic?.outline?.[0],
        subtopics: syllabusTopic?.outline,
        learningObjectives: [],
        difficulty: "UTME",
      };
      parts.push(teachingSessionBlock(context));
    }
    if (questionContext) {
      parts.push(`The student opened this JAMB tutor from a published question. Use it as current context only when relevant. Do not infer an official answer key from it.\n${questionContext}`);
    }
    const contextSubject = chat?.subject ? getJambSyllabusSubject(chat.subject) : null;
    const contextTopic = chat?.topic_id && contextSubject
      ? getJambSyllabusTopic(contextSubject.id, chat.topic_id)
      : undefined;
    if (contextTopic && contextSubject) {
      parts.push(`The student selected the syllabus topic "${contextTopic.title}" in ${contextSubject.label}. Use these uploaded-source outline points as a study scope: ${contextTopic.outline.join("; ")}. Source pages: ${contextTopic.sourcePages.join(", ")}. IMPORTANT: ${JAMB_SYLLABUS_REVIEW_NOTICE} Explain the material helpfully, but do not claim this source copy is the verified current official syllabus.`);
    }
    if (requestedTopicTitle && requestedSubject && !lessonMode) {
      const subjectLabel = subject ? JAMB_SUBJECT_INFO[subject].label : requestedSubject;
      parts.push(`The student opened this JAMB tutor from the published syllabus topic "${requestedTopicTitle}" in ${subjectLabel}. Use that topic as the study scope, explain it step by step, and connect it to past-question practice where useful.`);
    }
    return parts.length ? "\n\n" + parts.join("\n\n") : "";
  }, [
    questionContext, requestedTopicTitle, requestedSubject, subject,
    embeddedTeachingContext, lessonMode, syllabusTopic, embeddedDay,
  ]);

  const {
    chats,
    activeChatId,
    messages,
    isStreaming,
    listLoading,
    streamError,
    activeTopic,
    switchChat,
    newChat,
    deleteChat,
    renameChat,
    sendMessage,
    sendEdited,
    retry,
    stop,
  } = useStudyChat("jamb", tutorSystemPrompt, extraSystemContext);

  useEffect(() => {
    let active = true;
    if (!questionId) {
      setQuestionContext("");
      setQuestionContextTitle("");
      return;
    }
    getJambPublishedQuestionById(questionId)
      .then((question) => {
        if (!active || !question) return;
        setQuestionContext([
          `Subject: ${JAMB_SUBJECT_INFO[question.subject].label}`,
          `Year: ${question.year}`,
          `Question: ${question.question}`,
          `Options: ${question.options.map((option) => `${option.label}. ${option.text}`).join("\n")}`,
        ].join("\n"));
        setQuestionContextTitle(`${JAMB_SUBJECT_INFO[question.subject].label} · ${question.year}`);
      })
      .catch((reason: unknown) => {
        if (active) toast.error(friendlyErrorMessage(reason, "Could not load the question context. Please try again."));
      });
    return () => { active = false; };
  }, [questionId]);

  const createChat = useCallback(async () => {
    const id = await newChat(tutorSubjectValue, tutorTopicId);
    if (id) {
      if (onClose && tutorTopicTitle) autoTeachChatIdRef.current = id;
      setInput("");
      setEditingIndex(null);
      setDrawerOpen(false);
    }
    return id;
  }, [newChat, tutorSubjectValue, tutorTopicId, tutorTopicTitle, onClose]);

  const requestedChatKey = tutorSubjectValue
    ? `${tutorSubjectValue}:${tutorTopicId ? `topic:${tutorTopicId}` : "general"}`
    : "latest";

  // Enter the thread matching the requested subject/topic. A topic link must
  // never silently open an unrelated, most-recent conversation.
  useEffect(() => {
    if (listLoading || openedTargetChatKeyRef.current === requestedChatKey) return;
    openedTargetChatKeyRef.current = requestedChatKey;

    if (tutorTopicId && tutorSubjectValue) {
      const existing = findLatestTopicChat(chats, "jamb", tutorSubjectValue, tutorTopicId);
      if (existing) {
        void switchChat(existing.id);
      } else {
        void createChat().then((id) => {
          if (!id) openedTargetChatKeyRef.current = null;
        });
      }
      return;
    }

    if (tutorSubjectValue) {
      const existing = findLatestSubjectChat(chats, "jamb", tutorSubjectValue);
      if (existing) {
        void switchChat(existing.id);
      } else {
        void createChat().then((id) => {
          if (!id) openedTargetChatKeyRef.current = null;
        });
      }
      return;
    }

    if (!activeChatId && chats.length > 0) {
      void switchChat(chats[0].id);
    }
  }, [
    listLoading, requestedChatKey, tutorTopicId, tutorSubjectValue,
    chats, activeChatId, switchChat, createChat,
  ]);

  useEffect(() => {
    const targetChatId = autoTeachChatIdRef.current;
    if (!onClose || !targetChatId || activeChatId !== targetChatId || listLoading || messages.length > 0 || isStreaming || !tutorTopicTitle) return;
    autoTeachChatIdRef.current = null;
    const context = embeddedTeachingContext;
    const subjectLabel = context?.subjectLabel
      ?? (subject ? JAMB_SUBJECT_INFO[subject].label : requestedSubject ?? "this subject");
    const day = context?.day ?? embeddedDay;
    const description = context?.description;
    const subtopics = context?.subtopics ?? syllabusTopic?.outline ?? [];
    const objectives = context?.learningObjectives ?? [];
    const intro = `I want to learn about "${tutorTopicTitle}" step by step.${day ? ` This is Day ${day} of my JAMB 30-day syllabus study plan.` : ""}

Subject: ${subjectLabel}
${description ? `The topic covers: ${description}\n` : ""}${subtopics.length ? `Key subtopics: ${subtopics.join(", ")}\n` : ""}${objectives.length ? `My learning objectives for today are:\n${objectives.map((objective, index) => `${index + 1}. ${objective}`).join("\n")}\n` : ""}
Please teach me this topic thoroughly, step by step. Start from the fundamentals and build up to UTME depth. Use JAMB-style worked examples and check my understanding before moving to the next concept.`;
    void sendMessage(intro);
  }, [
    onClose, activeChatId, listLoading, messages.length, isStreaming,
    tutorTopicTitle, embeddedTeachingContext, embeddedDay, subject, requestedSubject,
    syllabusTopic, sendMessage,
  ]);

  const handleSend = useCallback(async (
    attachment: { base64: string; mimeType: string; name: string } | null,
  ) => {
    const text = input.trim();
    if ((!text && !attachment) || isStreaming) return;

    if (!activeChatId) return;
    setInput("");
    if (editingIndex !== null) {
      const index = editingIndex;
      setEditingIndex(null);
      void sendEdited(text, index);
    } else {
      void sendMessage(text, attachment);
    }
  }, [input, isStreaming, activeChatId, editingIndex, sendEdited, sendMessage]);

  const handleStarter = useCallback(async (text: string) => {
    if (isStreaming || !activeChatId) return;
    void sendMessage(text);
  }, [isStreaming, activeChatId, sendMessage]);

  const handleModePrompt = useCallback(async (text: string) => {
    if (isStreaming) return;
    setEditingIndex(null);
    if (!activeChatId) {
      const id = await createChat();
      if (!id) return;
    }
    void sendMessage(text);
  }, [isStreaming, activeChatId, createChat, sendMessage]);

  const handleEdit = useCallback((index: number, text: string) => {
    setEditingIndex(index);
    setInput(text);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingIndex(null);
    setInput("");
  }, []);

  const handleSelectChat = useCallback((id: string) => {
    void switchChat(id);
    setDrawerOpen(false);
    setEditingIndex(null);
    setInput("");
  }, [switchChat]);

  const activeChatMeta = chats.find((chat) => chat.id === activeChatId) ?? null;
  const activeChatSubject = activeChatMeta?.subject
    ? getJambSyllabusSubject(activeChatMeta.subject)
    : undefined;
  const activeChatTopic = activeChatMeta?.topic_id && activeChatSubject
    ? getJambSyllabusTopic(activeChatSubject.id, activeChatMeta.topic_id)
    : undefined;
  const visibleTutorSubject = activeChatSubject ?? syllabusSubject;
  const visibleTutorTopic = activeChatTopic ?? (activeChatMeta ? undefined : syllabusTopic);

  const sidebar = (
    <HistorySidebar
      chats={chats}
      activeChatId={activeChatId}
      loading={listLoading}
      onSelect={handleSelectChat}
      onNewChat={() => { void createChat(); }}
      onRename={(id, next) => void renameChat(id, next)}
      onDelete={(id) => void deleteChat(id)}
      onClose={isMobile ? () => setDrawerOpen(false) : undefined}
    />
  );

  return (
    <StudyChatShell
      programId="jamb"
      backTo="/jamb"
      backLabel={onClose ? "Back to lesson" : "Back to JAMB workspace"}
      onBack={onClose}
      lessonMode={Boolean(onClose)}
      lessonBadge={onClose ? (
        <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
          {visibleTutorSubject?.icon ?? "📘"} Day {embeddedDay ?? ""}
        </span>
      ) : undefined}
      headerActions={onComplete ? (
        <button
          type="button"
          onClick={onComplete}
          className="flex items-center gap-1.5 rounded-lg border border-primary/20 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
        >
          <CheckCircle className="h-3.5 w-3.5" />
          Done
        </button>
      ) : undefined}
      historyLabel="JAMB tutor history"
      title={activeChatMeta?.title ?? "Study Chat"}
      subtitle={
        visibleTutorSubject?.label
          ? `${visibleTutorSubject.label}${visibleTutorTopic ? ` · ${visibleTutorTopic.title}` : ""}`
          : "AI study room"
      }
      sidebar={sidebar}
      isMobile={isMobile}
      drawerOpen={drawerOpen}
      onDrawerOpenChange={setDrawerOpen}
      showTextbooks={showTextbooks}
      onTextbooksOpenChange={setShowTextbooks}
      onNewChat={() => { void createChat(); }}
    >
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {onClose && visibleTutorTopic && (
          <div className="border-b border-white/5 bg-gradient-to-r from-primary/[0.08] via-accent/[0.06] to-transparent">
            <div className="mx-auto max-w-4xl px-4 py-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15">
                  <GraduationCap className="h-4 w-4 text-primary" />
                </div>
                <div className="min-w-0">
                  <h1 className="truncate text-sm font-semibold text-foreground">{visibleTutorTopic.title}</h1>
                  <p className="truncate text-[11px] text-muted-foreground/70">{visibleTutorSubject?.label} · JAMB syllabus</p>
                </div>
              </div>
            </div>
          </div>
        )}
        {questionContext && (
          <div className="mx-auto w-full max-w-3xl px-4 pt-4">
            <section className="rounded-xl border border-primary/20 bg-primary/5 p-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 shrink-0 text-primary" />
                <p className="min-w-0 flex-1 truncate text-xs font-semibold text-primary">
                  Opened from a JAMB question{questionContextTitle ? ` · ${questionContextTitle}` : ""}
                </p>
                <button
                  type="button"
                  onClick={() => { setQuestionContext(""); setQuestionContextTitle(""); }}
                  aria-label="Remove question context"
                  className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">{questionContext}</p>
            </section>
          </div>
        )}

        {listLoading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <p className="text-sm text-muted-foreground">Loading your study chats…</p>
          </div>
        ) : activeChatId ? (
          <ThreadView
            messages={messages}
            isStreaming={isStreaming}
            streamError={streamError}
            editingIndex={editingIndex}
            activeTopic={activeTopic}
            onEdit={handleEdit}
            onRetry={() => void retry()}
            onStarter={(prompt) => void handleStarter(prompt)}
            starterPrompts={JAMB_TUTOR_STARTERS}
          />
        ) : chats.length > 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <p className="text-xs text-muted-foreground">Opening your latest JAMB chat…</p>
          </div>
        ) : (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-4 p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/15">
              <Sparkles className="h-6 w-6 text-primary" />
            </div>
            <h2 className="text-lg font-semibold">Start a study room</h2>
            <p className="max-w-sm text-sm text-muted-foreground">
              Choose a JAMB topic or start a general chat — your conversation is saved automatically.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild className="gap-1.5">
                <Link to="/jamb/syllabus">
                  <BookOpen className="mr-1.5 h-4 w-4" /> Browse syllabus
                </Link>
              </Button>
              <Button variant="outline" onClick={() => { void createChat(); }} className="gap-2">
                <Plus className="h-4 w-4" /> Start a general chat
              </Button>
            </div>
          </div>
        )}
      </main>

      {activeChatId && (
        <Composer
          value={input}
          onChange={setInput}
          onSend={(attachment) => { void handleSend(attachment); }}
          onStop={stop}
          isStreaming={isStreaming}
          placeholder={
            editingIndex !== null
              ? "Edit your message…"
              : visibleTutorSubject?.label
                ? `Ask about ${visibleTutorSubject.label}…`
                : "Ask your JAMB tutor…"
          }
          editing={editingIndex !== null}
          onCancelEdit={handleCancelEdit}
          onModePrompt={(prompt) => { void handleModePrompt(prompt); }}
        />
      )}
    </StudyChatShell>
  );

}
