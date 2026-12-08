import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from './ui/button';
import { Textarea } from './ui/textarea';

import { TypewriterContent } from './TypewriterContent';
import { useAttachment } from '@/hooks/useAttachment';
import { useAITutorChats, AIMessage } from '@/hooks/useAITutorChats';
import { useAuth } from '@/contexts/AuthContext';
import { useCompanionContext, useCompanionOpen } from '@/hooks/useCompanion';
import { Mascot } from '@/components/companion/Mascot';
import { CompanionQuickActions } from '@/components/companion/CompanionQuickActions';
import {
  Send, X, Loader2, MessageCircle, Minimize2,
  Plus, Image, FileText, Trash2, ChevronLeft,
  Copy, Pencil, Library, ChevronDown, Square, PenLine
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence, animate, useMotionValue, useMotionValueEvent, useReducedMotion, type PanInfo, type Variants } from 'framer-motion';
import { toast } from 'sonner';
import { streamChat as aiStreamChat, type QuestionRef } from '@/lib/ai-service';

import { TUTOR_SYSTEM_PROMPT, GENERAL_CHAT_PROMPT } from '@/lib/prompts';
import { getSyllabusContext } from '@/lib/syllabus-context';
import { searchRelevantChunks } from '@/lib/rag';
import {
  buildCompanionGreeting,
  buildCompanionSystemPrompt,
  getCompanionQuickActions,
  type CompanionQuickAction,
} from '@/lib/companion';

const springPanel = { type: "spring" as const, stiffness: 320, damping: 28, mass: 0.85 };
const springMessage = { type: "spring" as const, stiffness: 220, damping: 26, mass: 0.8 };

/** Where a thread must be cut when the user edits the message at `index`:
 *  the edited message and everything after it becomes stale. Returns the DB
 *  timestamp boundary (messages carry created_at once loaded/saved) so the
 *  rewind can be mirrored in storage. */
function resolveEditBoundary(list: AIMessage[], index: number): { ts: string | null; include: boolean } {
  const first = list.slice(index).find(m => m.created_at);
  if (first?.created_at) return { ts: first.created_at, include: true };
  for (let j = index - 1; j >= 0; j--) {
    const m = list[j];
    if (m.created_at) return { ts: m.created_at, include: false };
  }
  // Nothing persisted before this point → the whole stored thread is stale.
  return { ts: null, include: true };
}

const messageVariants = {
  initial: { opacity: 0, y: 14, scale: 0.96 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -10, scale: 0.96 }
};

const staggerContainer: Variants = {
  animate: {
    transition: { staggerChildren: 0.05, delayChildren: 0.08 }
  }
};

const staggerItem: Variants = {
  initial: { opacity: 0, y: 10, scale: 0.95 },
  animate: {
    opacity: 1, y: 0, scale: 1,
    transition: { type: "spring", stiffness: 200, damping: 24 }
  }
};

const BTN_SIZE = 56;
const FRICTION = 0.96;
const MOMENTUM_VEL_THRESHOLD = 0.8;
const SNAP_SPRING = { type: "spring" as const, stiffness: 220, damping: 22, mass: 0.85 };

/** Space held by the fixed bottom navigation, measured so safe areas count. */
function bottomReserve() {
  if (typeof document === "undefined") return 0;
  const nav = document.querySelector<HTMLElement>("nav.fixed.bottom-0");
  const measured = nav?.getBoundingClientRect().height ?? 0;
  return measured > 0 ? Math.ceil(measured + 8) : 84;
}

function findNearestCorner(x: number, y: number, btnSize: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cx = x + btnSize / 2;
  const cy = y + btnSize / 2;
  const corners = [
    { x: 0, y: 0 },
    { x: vw - btnSize, y: 0 },
    { x: 0, y: vh - btnSize - bottomReserve() },
    { x: vw - btnSize, y: vh - btnSize - bottomReserve() },
  ];
  let best = corners[0];
  let bestDist = Infinity;
  for (const c of corners) {
    const dx = cx - (c.x + btnSize / 2);
    const dy = cy - (c.y + btnSize / 2);
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) { bestDist = dist; best = c; }
  }
  return best;
}

const TypingDots = () => (
  <motion.div
    initial={{ opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    className="flex items-center gap-1 px-1"
  >
    {[0, 1, 2].map(i => (
      <motion.span
        key={i}
        animate={{ y: [0, -5, 0] }}
        transition={{ duration: 0.6, repeat: Infinity, ease: "easeInOut", delay: i * 0.15 }}
        className="w-1.5 h-1.5 rounded-full bg-primary/60"
      />
    ))}
  </motion.div>
);

function getInitialPosition() {
  try {
    const raw = localStorage.getItem('jupeb-ai-fab-pos');
    if (raw) {
      const pos = JSON.parse(raw);
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      pos.x = Math.min(Math.max(pos.x, 0), vw - BTN_SIZE);
      pos.y = Math.min(Math.max(pos.y, 0), vh - BTN_SIZE - bottomReserve());
      return pos;
    }
  } catch { /* JSON parse may fail for first-time users */ }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return { x: vw - 80, y: vh - BTN_SIZE - bottomReserve() - 12 };
}

export const FloatingAITutor = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const companionContext = useCompanionContext();
  const reduceMotion = useReducedMotion();
  const quickActions = useMemo(
    () => getCompanionQuickActions(companionContext),
    [companionContext],
  );
  const greeting = useMemo(
    () => buildCompanionGreeting(companionContext),
    [companionContext],
  );
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [showChatList, setShowChatList] = useState(false);

  // Menu entries and empty-state buttons summon Kito through this event.
  useCompanionOpen(useCallback(() => setIsOpen(true), []));

  const {
    chats, activeChatId, messages, setMessages,
    switchChat, newChat, deleteChat,
    saveUserMessage, saveAssistantMessage, deleteMessagesFrom,
  } = useAITutorChats();

  const activeChat = chats.find(c => c.id === activeChatId);

  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  /** Index of the message being edited (ChatGPT-style: nothing is removed or
   *  rewritten until the edited message is re-sent; cancel restores the draft). */
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const inputBeforeEditRef = useRef('');
  /** Controller for the in-flight AI response — aborted by the stop button. */
  const abortRef = useRef<AbortController | null>(null);
  /** Mirror of activeChatId for use inside async save callbacks. */
  const activeChatIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
    // A pending edit never survives a chat switch (indices would be stale).
    setEditingIndex(null);
  }, [activeChatId]);

  const [isAtBottom, setIsAtBottom] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const assistantContentRef = useRef('');
  const fabRef = useRef<HTMLButtonElement>(null);

  const initialPos = getInitialPosition();
  const x = useMotionValue(initialPos.x);
  const y = useMotionValue(initialPos.y);
  const posRef = useRef({ x: initialPos.x, y: initialPos.y });

  useMotionValueEvent(x, "change", (latest) => { posRef.current.x = latest; });
  useMotionValueEvent(y, "change", (latest) => { posRef.current.y = latest; });

  const [fabPos, setFabPosRaw] = useState(() => ({ x: initialPos.x, y: initialPos.y }));
  const setFabPos = useCallback((pos: { x: number; y: number }) => {
    setFabPosRaw(pos);
    try { localStorage.setItem('jupeb-ai-fab-pos', JSON.stringify(pos)); } catch { /* localStorage may be full */ }
  }, []);

  const [isSettling, setIsSettling] = useState(false);
  const [settleWobble, setSettleWobble] = useState(0);
  const settlingRef = useRef(false);
  const momentumRAF = useRef(0);
  const momentumVel = useRef({ vx: 0, vy: 0 });
  const animating = useRef(false);

  const { attachment, isProcessing, addAttachment, clearAttachment } = useAttachment();

  const copyMessage = useCallback(async (content: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(content);
      } else {
        const area = document.createElement('textarea');
        area.value = content;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const copied = document.execCommand('copy');
        area.remove();
        if (!copied) throw new Error('Clipboard unavailable');
      }
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Could not copy message');
    }
  }, []);

  /** Stage an edit: copy the message into the input, but keep it (and the
   *  rest of the thread) visible until the user re-sends or cancels. The
   *  actual rewind happens in handleStreamChat. */
  const editMessage = useCallback((index: number, content: string) => {
    if (isLoading) return; // never rewire the thread mid-response
    if (editingIndex === null) inputBeforeEditRef.current = input; // remember the draft once
    setEditingIndex(index);
    setInput(content);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [isLoading, editingIndex, input]);

  const cancelEdit = useCallback(() => {
    setEditingIndex(null);
    setInput(inputBeforeEditRef.current);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

  const computePanelOrigin = useCallback((): { top: number; left: number; width: number } => {
    const pw = 400;
    const ph = Math.min(540, window.innerHeight - 100);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 16;
    // The bottom navigation is fixed at every width; keep the panel above it.
    const bottomInset = bottomReserve();
    const fabCx = fabPos.x + BTN_SIZE / 2;
    const fabCy = fabPos.y + BTN_SIZE / 2;
    const nearLeft = fabCx < vw / 2;
    const nearTop = fabCy < vh / 2;
    const minLeft = pad;
    const maxLeft = Math.max(pad, vw - pw - pad);
    const minTop = pad;
    const maxTop = Math.max(pad, vh - ph - bottomInset);
    const left = clamp(nearLeft ? vw - pw - pad : pad, minLeft, maxLeft);
    const top = clamp(nearTop ? vh - ph - bottomInset : pad, minTop, maxTop);
    return { top, left, width: pw };
  }, [fabPos]);

  const computeOriginPct = useCallback((): { x: number; y: number } => {
    const origin = computePanelOrigin();
    const fabCx = fabPos.x + BTN_SIZE / 2;
    const fabCy = fabPos.y + BTN_SIZE / 2;
    const panelH = Math.min(540, window.innerHeight - 100);
    const relX = ((fabCx - origin.left) / origin.width) * 100;
    const relY = ((fabCy - origin.top) / panelH) * 100;
    return {
      x: clamp(relX, 0, 100),
      y: clamp(relY, 0, 100),
    };
  }, [fabPos, computePanelOrigin]);

  const snapToCorner = useCallback(() => {
    const unlock = () => {
      settlingRef.current = false;
      setIsSettling(false);
      animating.current = false;
    };

    if (animating.current) { unlock(); return; }

    const currentPos = posRef.current;
    const target = findNearestCorner(currentPos.x, currentPos.y, BTN_SIZE);
    const dx = Math.abs(currentPos.x - target.x);
    const dy = Math.abs(currentPos.y - target.y);

    if (dx < 1 && dy < 1) {
      unlock();
      setFabPos({ x: target.x, y: target.y });
      setSettleWobble(k => k + 1);
      return;
    }

    settlingRef.current = true;
    setIsSettling(true);
    animating.current = true;

    const safetyTimer = setTimeout(unlock, 3000);

    Promise.all([
      animate(x, target.x, SNAP_SPRING),
      animate(y, target.y, SNAP_SPRING),
    ]).then(() => {
      clearTimeout(safetyTimer);
      unlock();
      setFabPos({ x: target.x, y: target.y });
      setSettleWobble(k => k + 1);
    });
  }, [x, y, setFabPos]);

  const runMomentum = useCallback(() => {
    if (!momentumRAF.current) return;

    const currentX = x.get();
    const currentY = y.get();
    let vx = momentumVel.current.vx * FRICTION;
    let vy = momentumVel.current.vy * FRICTION;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let nx = currentX + vx;
    let ny = currentY + vy;

    if (nx < 0) { nx = 0; vx = -vx * 0.5; }
    else if (nx + BTN_SIZE > vw) { nx = vw - BTN_SIZE; vx = -vx * 0.5; }
    if (ny < 0) { ny = 0; vy = -vy * 0.5; }
    else if (ny + BTN_SIZE > vh - bottomReserve()) { ny = vh - BTN_SIZE - bottomReserve(); vy = -vy * 0.5; }

    x.set(nx);
    y.set(ny);
    momentumVel.current = { vx, vy };

    const speed = Math.sqrt(vx * vx + vy * vy);
    if (speed > MOMENTUM_VEL_THRESHOLD) {
      momentumRAF.current = requestAnimationFrame(runMomentum);
    } else {
      momentumRAF.current = 0;
      snapToCorner();
    }
  }, [x, y, snapToCorner]);

  const handleFabTap = useCallback(() => {
    if (settlingRef.current) return;
    setFabPos({ x: posRef.current.x, y: posRef.current.y });
    setIsOpen(true);
  }, [setFabPos]);

  const handleDragEnd = useCallback((_: unknown, info: PanInfo) => {
    settlingRef.current = false;
    setIsSettling(false);
    animating.current = false;
    if (momentumRAF.current) {
      cancelAnimationFrame(momentumRAF.current);
      momentumRAF.current = 0;
    }

    const vx = info.velocity.x;
    const vy = info.velocity.y;
    const speed = Math.sqrt(vx * vx + vy * vy);

    if (speed > MOMENTUM_VEL_THRESHOLD) {
      momentumVel.current = { vx: vx / 60, vy: vy / 60 };
      settlingRef.current = true;
      setIsSettling(true);
      momentumRAF.current = requestAnimationFrame(runMomentum);
    } else {
      snapToCorner();
    }
  }, [runMomentum, snapToCorner]);

  useEffect(() => {
    setFabPos({ x: posRef.current.x, y: posRef.current.y });
    const target = findNearestCorner(posRef.current.x, posRef.current.y, BTN_SIZE);
    const dx = Math.abs(posRef.current.x - target.x);
    const dy = Math.abs(posRef.current.y - target.y);
    if (dx > 1 || dy > 1) {
      animate(x, target.x, { type: "spring", stiffness: 250, damping: 26, mass: 0.8 });
      animate(y, target.y, { type: "spring", stiffness: 250, damping: 26, mass: 0.8 });
    }
    setFabPos({ x: target.x, y: target.y });

    const handleResize = () => {
      if (momentumRAF.current) {
        cancelAnimationFrame(momentumRAF.current);
        momentumRAF.current = 0;
      }
      const currentX = x.get();
      const currentY = y.get();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const clampedX = Math.min(Math.max(currentX, 0), vw - BTN_SIZE);
      const clampedY = Math.min(Math.max(currentY, 0), vh - BTN_SIZE - bottomReserve());
      const resizeTarget = findNearestCorner(clampedX, clampedY, BTN_SIZE);
      animate(x, resizeTarget.x, { type: "spring", stiffness: 250, damping: 26, mass: 0.8 });
      animate(y, resizeTarget.y, { type: "spring", stiffness: 250, damping: 26, mass: 0.8 });
      setFabPos({ x: resizeTarget.x, y: resizeTarget.y });
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (momentumRAF.current) {
        cancelAnimationFrame(momentumRAF.current);
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const scrollToBottom = useCallback((smooth = false) => {
    if (!scrollRef.current) return;
    if (smooth) scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    else scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      setIsAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!isOpen || !isAtBottom || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, isOpen, isAtBottom]);

  useEffect(() => {
    if (!isOpen || isMinimized || showChatList || !inputRef.current) return;
    const id = setTimeout(() => inputRef.current?.focus(), 100);
    return () => clearTimeout(id);
  }, [isOpen, isMinimized, showChatList]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  const showTyping = isLoading && (
    messages.length === 0 ||
    messages[messages.length - 1]?.role === 'user' ||
    (messages[messages.length - 1]?.role === 'assistant' && !messages[messages.length - 1]?.content)
  );

  const handleStreamChat = useCallback(async (userMessage: string) => {
    if (!activeChatId) return;
    const chatId = activeChatId;
    const userMsg: AIMessage = {
      role: 'user',
      content: userMessage,
      attachment: attachment ? { base64: attachment.base64, mimeType: attachment.mimeType, name: attachment.name } : null,
    };

    // Rewind mode: an edit is pending → drop the edited message and every
    // later message before appending the new one (stale replies must not
    // survive an edit), and mirror the same cut in the DB.
    const editBoundary = editingIndex !== null ? resolveEditBoundary(messages, editingIndex) : null;
    const baseMsgs = editingIndex !== null ? messages.slice(0, editingIndex) : messages;
    const newMsgs = [...baseMsgs, userMsg];
    setEditingIndex(null);
    setMessages(newMsgs);
    setIsLoading(true);
    const ac = new AbortController();
    abortRef.current = ac;
    setInput('');
    clearAttachment();
    assistantContentRef.current = '';

    if (editBoundary) {
      try {
        // Prune BEFORE inserting: the new row is newer than the boundary, so
        // running the delete after the insert would remove the new message too.
        await deleteMessagesFrom(chatId, editBoundary.ts, editBoundary.include);
      } catch (e) {
        console.warn('Could not prune edited messages from DB:', e);
      }
    }

    const savedUserIdx = newMsgs.length - 1;
    saveUserMessage(chatId, userMsg).then(saved => {
      if (!saved?.created_at || activeChatIdRef.current !== chatId) return;
      setMessages(prev => {
        const m = prev[savedUserIdx];
        if (m && m.role === 'user' && !m.created_at && m.content === userMsg.content) {
          const next = [...prev];
          next[savedUserIdx] = { ...m, id: saved.id, created_at: saved.created_at };
          return next;
        }
        return prev;
      });
    }).catch(console.error);

    const systemPrompt = buildCompanionSystemPrompt(
      TUTOR_SYSTEM_PROMPT + "\n\n" + GENERAL_CHAT_PROMPT + getSyllabusContext(),
      companionContext,
    );

    let ragContext = "";
    try {
      if (user?.id) ragContext = await searchRelevantChunks(userMessage, 'jupeb', user.id);
    } catch (e) { console.warn('RAG search failed:', e); }

    if (ac.signal.aborted || activeChatIdRef.current !== chatId) return;

    let acc = '';
    let firstToken = true;
    let activeQuestionRefs: QuestionRef[] = [];

    await aiStreamChat(systemPrompt, newMsgs.map(m => ({
      role: m.role,
      content: m.content,
      attachment: m.attachment?.base64
        ? { base64: m.attachment.base64, mimeType: m.attachment.mimeType, name: m.attachment.name }
        : null,
    })), {
      onDelta: (text) => {
        if (firstToken) {
          firstToken = false;
          setMessages(prev => [...prev, { role: 'assistant', content: '' }]);
        }
        acc += text;
        assistantContentRef.current = acc;
        setMessages(prev => {
          const arr = [...prev];
          if (arr.length && arr[arr.length - 1].role === 'assistant') {
            arr[arr.length - 1] = { role: 'assistant', content: acc, questionRefs: arr[arr.length - 1].questionRefs };
          }
          return arr;
        });
      },
      onQuestionReferences: (refs) => {
        activeQuestionRefs = refs;
        setMessages(prev => {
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
            const saved = await saveAssistantMessage(chatId, savedContent, activeQuestionRefs);
            // Stamp the local bubble with its DB timestamp so a later edit
            // can cut the stored thread at exactly this message.
            if (saved?.created_at && activeChatIdRef.current === chatId) {
              setMessages(prev => {
                for (let i = prev.length - 1; i >= 0; i--) {
                  const m = prev[i];
                  if (m.role === 'assistant' && !m.created_at && m.content === savedContent) {
                    const next = [...prev];
                    next[i] = { ...m, id: saved.id, created_at: saved.created_at };
                    return next;
                  }
                }
                return prev;
              });
            }
          } catch {
            console.warn('Save failed - chat may have been deleted during streaming');
          }
        }
        setIsLoading(false);
      },
      onError: (err) => {
        if (abortRef.current === ac) abortRef.current = null;
        if (firstToken) {
          setMessages(prev => [...prev, { role: 'assistant', content: '' }]);
        }
        toast.error(err);
        setIsLoading(false);
      },
    }, ragContext, undefined, ac.signal);
  }, [activeChatId, attachment, messages, setMessages, clearAttachment, saveUserMessage, saveAssistantMessage, deleteMessagesFrom, editingIndex, user?.id, companionContext]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if ((!input.trim() && !attachment) || isLoading) return;
    handleStreamChat(input.trim() || (attachment ? `[Attached: ${attachment.name}]` : ''));
  };

  /** ChatGPT-style stop: abort the stream, keep whatever already streamed
   *  (onDone still persists the partial answer). */
  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    // Drop a still-empty assistant placeholder (nothing streamed yet).
    setMessages(prev =>
      prev.length && prev[prev.length - 1].role === 'assistant' && !prev[prev.length - 1].content
        ? prev.slice(0, -1)
        : prev
    );
    setIsLoading(false);
  };

  const handleQuickPrompt = useCallback((prompt: string) => {
    if (isLoading) return;
    // A pending edit is abandoned — the prompt goes out as a normal turn.
    setEditingIndex(null);
    handleStreamChat(prompt);
  }, [isLoading, handleStreamChat]);

  /** Quick actions either send Kito's prepared prompt or navigate. */
  const handleQuickAction = useCallback((action: CompanionQuickAction) => {
    if (action.to) {
      setIsOpen(false);
      setIsMinimized(false);
      navigate(action.to);
      return;
    }
    if (action.prompt) handleQuickPrompt(action.prompt);
  }, [handleQuickPrompt, navigate]);

  const handleClose = () => {
    setIsOpen(false); setIsMinimized(false); setShowChatList(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) addAttachment(file);
    e.target.value = '';
  };



  if (!user) return null;

  const panelOrigin = computePanelOrigin();
  const originPct = computeOriginPct();

  return (
    <>
      <AnimatePresence mode="wait">
        {!isOpen ? (
          <motion.button
            key="fab"
            type="button"
            ref={fabRef}
            aria-label="Open Kito, your study companion"
            aria-haspopup="dialog"
            drag
            dragMomentum={false}
            dragElastic={0}
            dragConstraints={{
              left: 0,
              right: typeof window !== 'undefined' ? window.innerWidth - BTN_SIZE : 1000,
              top: 0,
              bottom: typeof window !== 'undefined' ? window.innerHeight - BTN_SIZE - bottomReserve() : 1000,
            }}
            onDragEnd={handleDragEnd}
            onTap={handleFabTap}
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{
              scale: 1,
              opacity: 1,
              rotate: settleWobble > 0 ? [0, -8, 5, -3, 1, 0] : 0,
            }}
            exit={{ scale: 0.85, opacity: 0, transition: { duration: 0.15 } }}
            transition={{
              scale: { type: "spring", stiffness: 300, damping: 20 },
              opacity: { duration: 0.2 },
              rotate: settleWobble > 0 ? { duration: 0.4, ease: [0.34, 1.56, 0.64, 1] } : { duration: 0 },
            }}
            onAnimationComplete={() => {
              if (settleWobble > 0) setSettleWobble(0);
            }}
            style={{
              position: 'fixed',
              left: 0,
              top: 0,
              x,
              y,
              zIndex: 50,
              touchAction: 'none',
              willChange: 'transform',
            }}
            className={cn(
              "w-14 h-14 rounded-full",
              "bg-card/85 backdrop-blur-xl",
              "border border-primary/25",
              "flex items-center justify-center",
              isSettling
                ? "shadow-2xl shadow-primary/50"
                : "shadow-lg shadow-primary/25 hover:shadow-xl hover:shadow-primary/40",
              "cursor-grab active:cursor-grabbing"
            )}
          >
            <motion.span
              className="absolute inset-0 rounded-full"
              style={{
                boxShadow: `0 0 0 2px hsla(38, 92%, 50%, ${isSettling ? 0.5 : 0.3})`,
              }}
              animate={reduceMotion ? { opacity: 0 } : { scale: [1, isSettling ? 1.8 : 1.55], opacity: [0.7, 0] }}
              transition={{
                duration: isSettling ? 0.5 : 2.2,
                repeat: reduceMotion ? 0 : Infinity,
                ease: "easeOut",
              }}
            />
            <Mascot
              state={isLoading ? "thinking" : "idle"}
              size={44}
              className="relative z-10"
            />
            <motion.span
              className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 bg-green-500 rounded-full border-2 border-background z-10"
              animate={reduceMotion ? { opacity: 1 } : {
                scale: [1, 1.2, 1],
                opacity: [1, 0.85, 1],
              }}
              transition={{ duration: 2.5, repeat: reduceMotion ? 0 : Infinity, ease: "easeInOut" }}
            />
          </motion.button>
        ) : (
          <motion.div
            key="panel"
            role="dialog"
            aria-modal={false}
            aria-label="Kito study companion"
            custom={originPct}
            initial={{ opacity: 0, scale: 0.06 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.06 }}
            transition={{
              scale: { type: "spring", stiffness: 350, damping: 30, mass: 0.9 },
              opacity: { duration: 0.2 },
            }}
            style={{
              position: 'fixed',
              top: panelOrigin.top,
              left: panelOrigin.left,
              width: panelOrigin.width,
              zIndex: 50,
              transformOrigin: `${originPct.x}% ${originPct.y}%`,
            }}
            className={cn(
              "max-w-[calc(100vw-3rem)]",
              isMinimized ? "h-auto" : "h-[540px] max-h-[calc(100vh-6rem)]",
              "bg-card/90 backdrop-blur-xl",
              "rounded-2xl border border-white/10",
              "shadow-2xl shadow-black/30",
              "flex flex-col overflow-hidden"
            )}
          >
            <StaggerContent delay={0.12}>
              <div
                className={cn(
                  "flex items-center justify-between p-3 shrink-0",
                  "bg-gradient-to-r from-primary/[0.08] via-accent/[0.06] to-transparent",
                  "border-b border-white/5",
                  isMinimized ? "cursor-pointer" : ""
                )}
                onClick={() => isMinimized && setIsMinimized(false)}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {showChatList && !isMinimized ? (
                    <h3 className="font-semibold text-sm text-foreground">Chat History</h3>
                  ) : (
                    <>
                      <Mascot
                        state={isLoading ? "thinking" : "idle"}
                        size={34}
                        label="Kito"
                        decorative={false}
                      />
                      <div className="min-w-0">
                        <h3 className="font-semibold text-sm text-foreground truncate">{activeChat?.title || 'Kito'}</h3>
                        {!isMinimized && (
                          <p className="text-[10px] text-muted-foreground">Your study companion</p>
                        )}
                      </div>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                  {!isMinimized && (
                    <>
                      <Button variant="ghost" size="icon" className="h-7 w-7 hover:bg-white/5" onClick={() => setShowChatList(!showChatList)} title="Chat history">
                        <ChevronLeft className={cn("w-4 h-4 transition-transform duration-200", showChatList && "rotate-180")} />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 hover:bg-white/5" onClick={() => newChat()} title="New chat">
                        <Plus className="w-4 h-4" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 hover:bg-white/5 relative" onClick={() => { setIsOpen(false); navigate('/study-chat?textbooks=1'); }} title="Textbooks">
                        <Library className="w-4 h-4" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 hover:bg-white/5" onClick={() => { setIsOpen(false); navigate('/whiteboard'); }} title="Open whiteboard">
                        <PenLine className="w-4 h-4" />
                      </Button>
                    </>
                  )}
                  <Button variant="ghost" size="icon" className="h-7 w-7 hover:bg-white/5" onClick={() => { if (isMinimized) setIsMinimized(false); else setIsMinimized(true); }} title={isMinimized ? "Expand" : "Minimize"}>
                    <Minimize2 className={cn("w-4 h-4 transition-transform duration-200", isMinimized && "rotate-180")} />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 hover:bg-white/5" onClick={handleClose} title="Close">
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </StaggerContent>

            {!isMinimized && (
              <>
                {showChatList ? (
                  <div className="flex-1 min-h-0 overflow-y-auto p-2">
                    <motion.div className="space-y-1" variants={staggerContainer} initial="initial" animate="animate">
                      {chats.map(chat => (
                        <motion.div
                          key={chat.id}
                          variants={staggerItem}
                          className={cn(
                            "flex items-center gap-2 p-2.5 rounded-lg cursor-pointer transition-colors group",
                            chat.id === activeChatId ? "bg-primary/10 border border-primary/20" : "hover:bg-white/5"
                          )}
                          onClick={() => { switchChat(chat.id); setShowChatList(false); }}
                        >
                          <MessageCircle className="w-4 h-4 text-muted-foreground shrink-0" />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium truncate">{chat.title}</p>
                          </div>
                          {chats.length > 1 && (
                            <Button
                              variant="ghost" size="icon"
                              className="h-6 w-6 opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100 [@media(pointer:coarse)]:group-hover:opacity-100 shrink-0"
                              onClick={(e) => { e.stopPropagation(); deleteChat(chat.id); }}
                            >
                              <Trash2 className="w-3 h-3 text-destructive" />
                            </Button>
                          )}
                        </motion.div>
                      ))}
                    </motion.div>
                  </div>
                ) : (
                  <>
                    <div className="flex-1 min-h-0 flex flex-col">
                      <div
                        ref={scrollRef}
                        className="flex-1 min-h-0 overflow-y-auto p-3 w-full"
                      >
                        {messages.length === 0 ? (
                          <motion.div
                            key="empty"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            className="h-full flex flex-col items-center justify-center text-center p-2"
                          >
                            <Mascot
                              state={isLoading ? "thinking" : "encouraging"}
                              size={64}
                              className="mb-2"
                            />
                            <h4 className="text-sm font-semibold mb-1">Kito, your study companion</h4>
                            <p className="text-xs text-muted-foreground mb-4 max-w-[30ch]">
                              {greeting}
                            </p>
                            <CompanionQuickActions
                              actions={quickActions}
                              onAction={handleQuickAction}
                              disabled={isLoading}
                            />
                          </motion.div>
                        ) : (
                          <motion.div
                            className="space-y-3 w-full"
                            initial="initial"
                            animate="animate"
                          >
                            <AnimatePresence mode="wait">
                              {messages.map((msg, i) => (
                                <motion.div
                                  key={msg.id || `msg-${i}`}
                                  layout
                                  variants={messageVariants}
                                  initial="initial"
                                  animate="animate"
                                  transition={springMessage}
                                  className={cn(
                                    "flex gap-2 w-full",
                                    msg.role === 'user' ? "justify-end" : "justify-start"
                                  )}
                                >
                                  {msg.role === 'assistant' && (
                                    <Mascot
                                      size={24}
                                      className="mt-1 shrink-0"
                                      label="Kito"
                                    />
                                  )}
                                  <div
                                    className={cn(
                                      "rounded-xl px-3 py-2 min-w-0 relative group",
                                      "max-w-[85%]",
                                      msg.role === 'assistant'
                                        ? "bg-white/[0.06] border border-white/5 text-foreground"
                                        : "bg-gradient-to-br from-primary to-accent text-primary-foreground shadow-sm shadow-primary/20",
                                      editingIndex === i && "ring-2 ring-primary/80 ring-offset-1 ring-offset-background"
                                    )}
                                    style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }}
                                  >
                                    {msg.attachment && (
                                      <div className="flex items-center gap-1 mb-1 text-[10px] opacity-75">
                                        {msg.attachment?.mimeType?.startsWith('image/') ? <Image className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                                        <span className="truncate">{msg.attachment.name}</span>
                                      </div>
                                    )}
                                    {msg.role === 'assistant' ? (
                                      <div className="prose prose-sm prose-invert max-w-full min-w-0 break-words [overflow-wrap:anywhere]">
                                        <TypewriterContent
                                          content={msg.content}
                                          animate={isLoading && i === messages.length - 1}
                                          className="text-xs leading-relaxed"
                                        />
                                      </div>
                                    ) : (
                                      <p className="text-xs whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{msg.content}</p>
                                    )}
                                    {msg.content && (
                                      <motion.div
                                        initial={{ opacity: 0 }}
                                        whileInView={{ opacity: 1 }}
                                        className={cn(
                                          "absolute -top-2 right-1 flex items-center gap-0.5",
                                          "opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100 [@media(pointer:coarse)]:group-hover:opacity-100 transition-opacity duration-150",
                                          "bg-background/80 backdrop-blur-md rounded-md px-1 py-0.5 shadow-sm border border-white/10"
                                        )}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => copyMessage(msg.content!)}
                                          className="p-0.5 rounded hover:bg-white/10 transition-colors"
                                          title="Copy message"
                                        >
                                          <Copy className="w-3 h-3 text-muted-foreground hover:text-foreground" />
                                        </button>
                                        {msg.role === 'user' && !isLoading && (
                                          <button
                                            type="button"
                                            onClick={() => editMessage(i, msg.content!)}
                                            className="p-0.5 rounded hover:bg-white/10 transition-colors"
                                            title="Edit message"
                                          >
                                            <Pencil className="w-3 h-3 text-muted-foreground hover:text-foreground" />
                                          </button>
                                        )}
                                      </motion.div>
                                    )}
                                  </div>
                                  {msg.role === 'user' && (
                                    <div className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 bg-primary/20 mt-1">
                                      <span className="text-[10px] font-medium text-primary">You</span>
                                    </div>
                                  )}
                                </motion.div>
                              ))}
                            </AnimatePresence>
                            {showTyping && (
                              <div className="flex gap-2 justify-start">
                                <Mascot
                                  state="thinking"
                                  size={24}
                                  className="shrink-0"
                                />
                                <div className="bg-white/[0.06] border border-white/5 rounded-xl px-3 py-2.5">
                                  <TypingDots />
                                </div>
                              </div>
                            )}
                          </motion.div>
                        )}
                        <AnimatePresence>
                          {!isAtBottom && messages.length > 5 && (
                            <motion.button
                              initial={{ opacity: 0, scale: 0.8, y: 10 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.8, y: 10 }}
                              transition={{ type: "spring", stiffness: 300, damping: 25 }}
                              onClick={() => scrollToBottom()}
                              className="sticky bottom-2 left-1/2 -translate-x-1/2 z-10 w-8 h-8 rounded-full bg-primary shadow-lg shadow-primary/30 flex items-center justify-center hover:bg-primary/90 transition-colors"
                            >
                              <ChevronDown className="w-4 h-4 text-primary-foreground" />
                            </motion.button>
                          )}
                        </AnimatePresence>
                      </div>

                      {attachment && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="border-t border-white/5 bg-white/[0.02] flex items-center gap-2 px-3 py-1.5 shrink-0"
                        >
                          {attachment.preview ? (
                            <img src={attachment.preview} alt="" className="w-8 h-8 rounded object-cover" loading="lazy" />
                          ) : (
                            <FileText className="w-4 h-4 text-primary shrink-0" />
                          )}
                          <span className="text-xs truncate flex-1">{attachment.name}</span>
                          <Button variant="ghost" size="icon" className="h-5 w-5 shrink-0 hover:bg-white/10" onClick={clearAttachment}>
                            <X className="w-3 h-3" />
                          </Button>
                        </motion.div>
                      )}

                      <div className="shrink-0 border-t border-white/5 bg-background/30">
                        <StaggerContent delay={0.25}>
                          <form onSubmit={handleSubmit} className="p-3">
                        {editingIndex !== null && (
                          <div className="flex items-center gap-2 pb-2 text-[11px] text-muted-foreground border-b border-white/5 mb-2">
                            <Pencil className="w-3 h-3 shrink-0" />
                            <span className="flex-1 truncate">Editing message — the thread rewinds when you re-send</span>
                            <button
                              type="button"
                              onClick={cancelEdit}
                              className="p-1 rounded hover:bg-white/10 transition-colors"
                              title="Cancel edit"
                              aria-label="Cancel edit"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                        <div className="flex gap-2 items-end">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept=".pdf,.txt,.png,.jpg,.jpeg,.webp"
                            onChange={handleFileChange}
                            className="hidden"
                          />
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={isLoading || isProcessing}
                            className={cn(
                              "w-8 h-8 rounded-full flex items-center justify-center shrink-0",
                              "bg-primary/10 hover:bg-primary/20 text-primary transition-colors",
                              "disabled:opacity-50 disabled:cursor-not-allowed"
                            )}
                            title="Attach file"
                          >
                            {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                          </button>
                          <div className="relative flex-1 min-w-0">
                            <Textarea
                              ref={inputRef}
                              value={input}
                              onChange={(e) => setInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  handleSubmit(e);
                                }
                              }}
                              placeholder={attachment ? "Describe what you need help with..." : "Ask me anything..."}
                              className="min-h-[40px] max-h-[80px] resize-none text-sm flex-1 min-w-0 bg-white/5 border-white/10 focus:border-primary/40 focus:ring-1 focus:ring-primary/20 transition-all"
                              rows={1}
                              disabled={isLoading}
                            />
                          </div>
                          {isLoading ? (
                            <motion.button
                              type="button"
                              onClick={handleStop}
                              whileHover={{ scale: 1.05 }}
                              whileTap={{ scale: 0.95 }}
                              title="Stop response"
                              aria-label="Stop response"
                              className={cn(
                                "shrink-0 h-8 w-8 rounded-full flex items-center justify-center",
                                "bg-foreground text-background shadow-sm",
                                "hover:opacity-90 transition-opacity"
                              )}
                            >
                              <Square className="w-3.5 h-3.5" fill="currentColor" />
                            </motion.button>
                          ) : (
                            <motion.button
                              type="submit"
                              whileHover={{ scale: 1.05 }}
                              whileTap={{ scale: 0.95 }}
                              disabled={!input.trim() && !attachment}
                              className={cn(
                                "shrink-0 h-8 w-8 rounded-full flex items-center justify-center",
                                "bg-primary text-primary-foreground shadow-sm shadow-primary/30",
                                "hover:bg-primary/90 transition-colors",
                                "disabled:opacity-50 disabled:cursor-not-allowed"
                              )}
                            >
                              <Send className="w-4 h-4" />
                            </motion.button>
                          )}
                        </div>
                      </form>
                    </StaggerContent>
                    </div>
                    </div>
                  </>
                )}
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

    </>
  );
};

function StaggerContent({ children, delay = 0, className }: { children: React.ReactNode; delay?: number; className?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, filter: 'blur(4px)' }}
      animate={{ opacity: 1, filter: 'blur(0px)' }}
      transition={{ duration: 0.35, delay, ease: [0.23, 1, 0.32, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
