import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { streamChat } from '@/lib/ai-service';
import type { QuestionRef } from '@/lib/ai-service';
import { normalizeQuestionRefs } from '@/lib/question-references';
import { TUTOR_SYSTEM_PROMPT, GENERAL_CHAT_PROMPT } from '@/lib/prompts';
import { getSyllabusContext, buildTopicSystemPrompt } from '@/lib/syllabus-context';
import { searchRelevantChunksWithEmbedding } from '@/lib/rag';
import type { AIMessage } from '@/hooks/useAITutorChats';
import type { SyllabusTopic } from '@/types/syllabus';
import type { Subject } from '@/types/question';
import type { ExamProgramId } from '@/lib/exam-program';
import {
  CHAT_SELECT_COLS,
  canUseSyllabusTopicContext,
  type StudyChatMeta,
  findSyllabusTopic,
  resolveEditBoundary,
  topicChatTitle,
  trimMessagesForContext,
} from '@/lib/study-chat';

export interface ActiveStudyTopic {
  topic: SyllabusTopic;
  subject: Subject;
  subtopic: string | null;
}

/**
 * Study Chat state: persistent AI threads stored in `ai_chats` /
 * `ai_chat_messages`, isolated by exam programme while retaining the same
 * streaming, stop, edit-rewind, topic-thread and retry behavior for each
 * workspace.
 */
export function useStudyChat(
  examProgramId: ExamProgramId = 'jupeb',
  customSystemPrompt?: string,
  extraSystemContext: string | ((chat: StudyChatMeta | null) => string) = '',
) {
  const { user, loading: authLoading } = useAuth();
  const [chats, setChats] = useState<StudyChatMeta[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AIMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [activeTopic, setActiveTopic] = useState<ActiveStudyTopic | null>(null);

  const messagesRef = useRef<AIMessage[]>([]);
  const chatsRef = useRef<StudyChatMeta[]>([]);
  const activeChatIdRef = useRef<string | null>(null);
  const activeTopicRef = useRef<ActiveStudyTopic | null>(null);
  const isStreamingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const assistantContentRef = useRef('');
  const messageLoadGenerationRef = useRef(0);

  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { chatsRef.current = chats; }, [chats]);
  useEffect(() => { activeChatIdRef.current = activeChatId; }, [activeChatId]);
  useEffect(() => { activeTopicRef.current = activeTopic; }, [activeTopic]);
  useEffect(() => { isStreamingRef.current = isStreaming; }, [isStreaming]);

  const loadChats = useCallback(async (): Promise<StudyChatMeta[]> => {
    if (!user) { setChats([]); return []; }
    const { data } = await supabase
      .from('ai_chats')
      .select(CHAT_SELECT_COLS)
      .eq('user_id', user.id)
      .eq('exam_program_id', examProgramId)
      .order('updated_at', { ascending: false });
    const rows = (data ?? []) as unknown as StudyChatMeta[];
    setChats(rows);
    return rows;
  }, [user, examProgramId]);

  const loadMessages = useCallback(async (chatId: string) => {
    const generation = ++messageLoadGenerationRef.current;
    const { data } = await supabase
      .from('ai_chat_messages')
      .select('id,role,content,attachment,created_at,question_refs')
      .eq('chat_id', chatId)
      .order('created_at', { ascending: true });
    const msgs: AIMessage[] = ((data ?? []) as Array<{
      id: string; role: string; content: string;
      attachment: AIMessage['attachment']; created_at: string; question_refs: unknown;
    }>).map((m) => ({
      id: m.id,
      created_at: m.created_at,
      role: m.role as 'user' | 'assistant',
      content: m.content,
      attachment: m.attachment,
      questionRefs: normalizeQuestionRefs(m.question_refs),
    }));
    if (generation === messageLoadGenerationRef.current && activeChatIdRef.current === chatId) setMessages(msgs);
  }, []);

  /** Point the UI at a row (selection without a lookup). */
  const adoptChat = useCallback(async (row: StudyChatMeta | null) => {
    abortRef.current?.abort();
    abortRef.current = null;
    isStreamingRef.current = false;
    setIsStreaming(false);
    activeChatIdRef.current = row?.id ?? null;
    setActiveChatId(row?.id ?? null);
    setStreamError(null);
    if (!row) {
      setMessages([]);
      setActiveTopic(null);
      return;
    }
    if (row.topic_id && canUseSyllabusTopicContext(examProgramId, row.topic_id)) {
      const found = findSyllabusTopic(row.topic_id);
      setActiveTopic(found ? { topic: found.topic, subject: found.subject, subtopic: row.subtopic } : null);
    } else {
      setActiveTopic(null);
    }
    await loadMessages(row.id);
  }, [loadMessages, examProgramId]);

  const createTopicChat = useCallback(async (
    topic: SyllabusTopic,
    subject: Subject,
    subtopic?: string | null,
  ): Promise<string | null> => {
    if (!user || examProgramId !== 'jupeb') return null;
    const { data, error } = await supabase
      .from('ai_chats')
      .insert({
        user_id: user.id,
        exam_program_id: examProgramId,
        title: topicChatTitle(topic.name),
        topic_id: topic.id,
        subtopic: subtopic ?? null,
        subject,
      })
      .select(CHAT_SELECT_COLS)
      .single();
    if (error || !data) {
      console.error('Could not create topic chat:', error);
      toast.error('Could not start a study room. Please try again.');
      return null;
    }
    const row = data as unknown as StudyChatMeta;
    setChats((prev) => [row, ...prev.filter((c) => c.id !== row.id)]);
    setActiveChatId(row.id);
    setMessages([]);
    setStreamError(null);
    setActiveTopic({ topic, subject, subtopic: subtopic ?? null });
    return row.id;
  }, [user, examProgramId]);

  /** Syllabus entry point: resume the topic's newest thread, else create one. */
  const openTopic = useCallback(async (
    topic: SyllabusTopic,
    subject: Subject,
    subtopic?: string | null,
  ): Promise<string | null> => {
    if (!user || examProgramId !== 'jupeb') return null;
    const { data } = await supabase
      .from('ai_chats')
      .select(CHAT_SELECT_COLS)
      .eq('user_id', user.id)
      .eq('exam_program_id', examProgramId)
      .eq('topic_id', topic.id)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      const row = data as unknown as StudyChatMeta;
      setChats((prev) => (prev.some((c) => c.id === row.id) ? prev : [row, ...prev]));
      await adoptChat(row);
      // Resume keeps the original subtopic focus; refresh it when this click
      // named one and the thread never had one.
      if (!row.subtopic && subtopic) {
        supabase.from('ai_chats').update({ subtopic }).eq('id', row.id).then(() => undefined);
        setActiveTopic((prev) => (prev ? { ...prev, subtopic } : prev));
        setChats((prev) => prev.map((c) => (c.id === row.id ? { ...c, subtopic } : c)));
      }
      return row.id;
    }
    return createTopicChat(topic, subject, subtopic);
  }, [user, examProgramId, adoptChat, createTopicChat]);

  const switchChat = useCallback(async (chatId: string) => {
    const row = chatsRef.current.find((c) => c.id === chatId) ?? null;
    if (!row) return;
    await adoptChat(row);
  }, [adoptChat]);

  /** Sidebar "+ New chat": a topic-less thread (generic tutor prompt). */
  const newChat = useCallback(async (subject?: string, topicId?: string): Promise<string | null> => {
    if (!user) return null;
    const { data, error } = await supabase
      .from('ai_chats')
      .insert({
        user_id: user.id,
        exam_program_id: examProgramId,
        title: 'New Chat',
        subject: subject ?? null,
        topic_id: topicId ?? null,
      })
      .select(CHAT_SELECT_COLS)
      .single();
    if (error || !data) {
      toast.error('Could not create a new chat. Please try again.');
      return null;
    }
    const row = data as unknown as StudyChatMeta;
    setChats((prev) => [row, ...prev]);
    await adoptChat(row);
    return row.id;
  }, [user, examProgramId, adoptChat]);

  const deleteChat = useCallback(async (chatId: string) => {
    if (!user) return;
    await supabase.from('ai_chats').delete().eq('id', chatId).eq('user_id', user.id).eq('exam_program_id', examProgramId);
    const remaining = chatsRef.current.filter((c) => c.id !== chatId);
    setChats(remaining);
    if (activeChatIdRef.current === chatId) {
      await adoptChat(remaining[0] ?? null);
    }
  }, [user, examProgramId, adoptChat]);

  const renameChat = useCallback(async (chatId: string, title: string) => {
    const clean = title.trim().slice(0, 60) || 'New Chat';
    if (!user) return;
    const { error } = await supabase.from('ai_chats').update({ title: clean }).eq('id', chatId).eq('user_id', user.id).eq('exam_program_id', examProgramId);
    if (error) {
      toast.error('Could not rename the chat.');
      return;
    }
    setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, title: clean } : c)));
  }, [user, examProgramId]);

  /** Rewind stored history from an edit point (same contract as the floating tutor). */
  const deleteMessagesFrom = useCallback(async (
    chatId: string,
    fromCreatedAt: string | null,
    inclusive = true,
  ) => {
    if (!user) return;
    let q = supabase.from('ai_chat_messages').delete().eq('chat_id', chatId);
    if (fromCreatedAt) {
      q = inclusive ? q.gte('created_at', fromCreatedAt) : q.gt('created_at', fromCreatedAt);
    }
    const { error } = await q;
    if (error) throw error;
  }, [user]);

  /** One model turn: optimistic user bubble → persist → stream → persist. */
  const runTurn = useCallback(async (
    base: AIMessage[],
    userText: string,
    opts: { persistUser?: boolean; attachment?: { base64: string; mimeType: string; name: string } | null } = {},
  ) => {
    const chatId = activeChatIdRef.current;
    if (!chatId || !user || !userText.trim() || isStreamingRef.current) return;
    const userId = user.id; // captured: auth may change while the stream runs
    const persistUser = opts.persistUser !== false;

    const userMsg: AIMessage = { role: 'user', content: userText, attachment: opts.attachment ?? null };
    const newMsgs = [...base, userMsg];
    setMessages(newMsgs);
    setIsStreaming(true);
    isStreamingRef.current = true;
    setStreamError(null);
    assistantContentRef.current = '';
    const ac = new AbortController();
    abortRef.current = ac;

    if (persistUser) {
      const savedUserIdx = newMsgs.length - 1;
      try {
          const { data: saved } = await supabase
            .from('ai_chat_messages')
            .insert({ chat_id: chatId, user_id: userId, role: 'user', content: userText, attachment: opts.attachment ?? null })
            .select('id,created_at')
            .single();
          if (!saved) throw new Error('Message save returned no row');
          if (activeChatIdRef.current !== chatId) return;
          // Stamp the local bubble so a later edit can cut at this message.
          setMessages((prev) => {
            const m = prev[savedUserIdx];
            if (m && m.role === 'user' && !m.created_at && m.content === userText) {
              const next = [...prev];
              next[savedUserIdx] = { ...m, id: saved.id, created_at: saved.created_at };
              return next;
            }
            return prev;
          });
      } catch (e) {
        console.error('Could not persist user message:', e);
        setMessages((prev) => prev.filter((m) => m !== userMsg));
        setIsStreaming(false);
        isStreamingRef.current = false;
        setStreamError('Your message could not be saved. Check your connection and try again.');
        return;
      }

      // Auto-title only generic chats (topic threads are titled at creation).
      const chat = chatsRef.current.find((c) => c.id === chatId);
      void (async () => {
        try {
          if (chat && chat.title === 'New Chat') {
            const title = (userText.split(/\s+/).filter(Boolean).slice(0, 6).join(' ') || 'New Chat').slice(0, 60);
            const { error } = await supabase
              .from('ai_chats')
              .update({ title, updated_at: new Date().toISOString() })
              .eq('id', chatId)
              .eq('exam_program_id', examProgramId);
            if (!error) setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, title } : c)));
          } else {
            await supabase.from('ai_chats').update({ updated_at: new Date().toISOString() }).eq('id', chatId).eq('exam_program_id', examProgramId);
          }
        } catch {
          /* best-effort bookkeeping — next message retries the bump */
        }
      })();
    }

    if (ac.signal.aborted || activeChatIdRef.current !== chatId) return;

    let ragContext = '';
    let ragEmbedding: number[] | undefined;
    try {
      if (user?.id) {
        const relevant = await searchRelevantChunksWithEmbedding(userText, examProgramId, user.id);
        ragContext = relevant.context;
        ragEmbedding = relevant.embedding ?? undefined;
      }
    } catch (e) {
      console.warn('RAG search failed:', e);
    }

    if (ac.signal.aborted || activeChatIdRef.current !== chatId) return;

    const topic = activeTopicRef.current;
    const activeChat = chatsRef.current.find((chat) => chat.id === chatId) ?? null;
    const chatExtraSystemContext = typeof extraSystemContext === 'function'
      ? extraSystemContext(activeChat)
      : extraSystemContext;
    const systemPrompt = topic && examProgramId === 'jupeb'
      ? buildTopicSystemPrompt(topic.topic, topic.subject, topic.subtopic)
      : examProgramId === 'jamb'
        ? (customSystemPrompt ?? TUTOR_SYSTEM_PROMPT) + chatExtraSystemContext
        : (customSystemPrompt ?? TUTOR_SYSTEM_PROMPT) + '\n\n' + GENERAL_CHAT_PROMPT + getSyllabusContext() + chatExtraSystemContext;
    const subject = topic?.subject ?? (activeChat?.subject ?? undefined);

    let acc = '';
    let firstToken = true;
    let activeQuestionRefs: QuestionRef[] = [];

    await streamChat(
      systemPrompt,
      trimMessagesForContext(newMsgs).map((m) => ({ role: m.role, content: m.content, attachment: m.attachment?.base64 ? { base64: m.attachment.base64, mimeType: m.attachment.mimeType, name: m.attachment.name } : undefined })),
      {
        onDelta: (text) => {
          if (activeChatIdRef.current !== chatId) return;
          if (firstToken) {
            firstToken = false;
            setMessages((prev) => [...prev, {
              role: 'assistant',
              content: '',
              questionRefs: activeQuestionRefs,
            }]);
          }
          acc += text;
          assistantContentRef.current = acc;
          setMessages((prev) => {
            const arr = [...prev];
            if (arr.length && arr[arr.length - 1].role === 'assistant') {
              arr[arr.length - 1] = {
                role: 'assistant',
                content: acc,
                questionRefs: arr[arr.length - 1].questionRefs ?? activeQuestionRefs,
              };
            }
            return arr;
          });
        },
        onQuestionReferences: (refs) => {
          if (activeChatIdRef.current !== chatId) return;
          activeQuestionRefs = normalizeQuestionRefs(refs);
          setMessages((prev) => {
            const arr = [...prev];
            if (arr.length && arr[arr.length - 1].role === 'assistant') {
              arr[arr.length - 1] = { ...arr[arr.length - 1], questionRefs: refs };
            }
            return arr;
          });
        },
        onDone: async () => {
          if (abortRef.current === ac) abortRef.current = null;
          if (!firstToken && assistantContentRef.current) {
            try {
              const savedContent = assistantContentRef.current;
              const { data: saved } = await supabase
                .from('ai_chat_messages')
                .insert({
                  chat_id: chatId,
                  user_id: userId,
                  role: 'assistant',
                  content: savedContent,
                  question_refs: activeQuestionRefs.map((ref) => ({
                    question_id: ref.question_id,
                    subject: ref.subject,
                    year: ref.year,
                    category: ref.category,
                  })),
                })
                .select('id,created_at')
                .single();
              if (saved?.created_at && activeChatIdRef.current === chatId) {
                setMessages((prev) => {
                  for (let i = prev.length - 1; i >= 0; i--) {
                    const m = prev[i];
                    if (m.role === 'assistant' && !m.created_at && m.content === savedContent) {
                      const next = [...prev];
                      next[i] = { ...m, id: saved.id as string, created_at: saved.created_at as string };
                      return next;
                    }
                  }
                  return prev;
                });
              }
            } catch {
              console.warn('Assistant message save failed (chat may have been deleted mid-stream)');
            }
          }
          if (activeChatIdRef.current === chatId) {
            setIsStreaming(false);
            isStreamingRef.current = false;
          }
        },
        onError: (err) => {
          if (activeChatIdRef.current !== chatId) return;
          if (abortRef.current === ac) abortRef.current = null;
          toast.error(err);
          if (firstToken) {
            // Nothing streamed — drop any empty placeholder and offer Retry.
            setMessages((prev) => (
              prev.length && prev[prev.length - 1].role === 'assistant' && !prev[prev.length - 1].content
                ? prev.slice(0, -1)
                : prev
            ));
            setStreamError(err);
          }
          setIsStreaming(false);
          isStreamingRef.current = false;
        },
      },
      ragContext,
      subject,
      ac.signal,
      [
        subject || "",
        topic?.topic.name || "",
        topic?.topic.description || "",
        topic?.subtopic || "",
        userText,
      ].filter(Boolean).join("\n"),
      examProgramId,
      ragEmbedding,
      "chat",
    );
  }, [user, examProgramId, customSystemPrompt, extraSystemContext]);

  const sendMessage = useCallback(async (text: string, attachment?: { base64: string; mimeType: string; name: string } | null) => {
    await runTurn(messagesRef.current, text || (attachment ? `[Attached: ${attachment.name}]` : ''), { attachment });
  }, [runTurn]);

  /** Edit: rewind the thread to the edited message, then re-run the turn. */
  const sendEdited = useCallback(async (text: string, editIndex: number) => {
    const chatId = activeChatIdRef.current;
    if (!chatId || editIndex < 0 || editIndex >= messagesRef.current.length) return;
    const boundary = resolveEditBoundary(messagesRef.current, editIndex);
    try {
      await deleteMessagesFrom(chatId, boundary.ts, boundary.include);
    } catch (e) {
      console.warn('Could not prune edited messages from DB:', e);
    }
    await runTurn(messagesRef.current.slice(0, editIndex), text);
  }, [deleteMessagesFrom, runTurn]);

  /** Retry after a pre-token stream failure: the user row is already
   *  persisted, so re-run the turn without inserting it again. */
  const retry = useCallback(async () => {
    const list = messagesRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === 'user') {
        await runTurn(list.slice(0, i), list[i].content, { persistUser: false, attachment: list[i].attachment?.base64 ? list[i].attachment as { base64: string; mimeType: string; name: string } : null });
        return;
      }
    }
  }, [runTurn]);

  /** ChatGPT-style stop: abort, keep whatever streamed (onDone persists it). */
  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages((prev) => (
      prev.length && prev[prev.length - 1].role === 'assistant' && !prev[prev.length - 1].content
        ? prev.slice(0, -1)
        : prev
    ));
    setIsStreaming(false);
    isStreamingRef.current = false;
  }, []);

  // Load the active programme's history once auth settles.
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setChats([]);
      setActiveChatId(null);
      setMessages([]);
      setListLoading(false);
      return;
    }
    let cancelled = false;
    setListLoading(true);
    loadChats()
      .catch((e) => console.error('Could not load study chats:', e))
      .finally(() => { if (!cancelled) setListLoading(false); });
    return () => { cancelled = true; };
  }, [user, authLoading, loadChats]);

  // Abort any in-flight stream when the page unmounts.
  useEffect(() => () => { abortRef.current?.abort(); }, []);

  return {
    chats,
    activeChatId,
    messages,
    isStreaming,
    listLoading,
    streamError,
    activeTopic,
    openTopic,
    switchChat,
    newChat,
    deleteChat,
    renameChat,
    sendMessage,
    sendEdited,
    retry,
    stop,
  };
}
