import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { shouldMarkReadOnArrival, applyPeerReadBroadcast } from '@/lib/read-receipts';
import { getVoiceNoteFileExtension, formatVoiceNoteDuration, isDuplicateStorageUploadError } from '@/lib/voice-note';
import { friendlyErrorMessage } from '@/lib/user-facing-error';

const DEBUG = import.meta.env.DEV;

function debug(...args: unknown[]) {
  if (DEBUG) console.log(...args);
}

function debugWarn(...args: unknown[]) {
  if (DEBUG) console.warn(...args);
}

const CROSS_TAB_CHANNEL_PREFIX = 'jupeb-unread-sync:';
const MAX_RETRIES = 3;
const UNREAD_CACHE_KEY_PREFIX = 'jupeb-unread-cache:';
const CACHE_TTL = 5 * 60 * 1000;

async function alreadyPersistedMessage(clientMessageId: string): Promise<boolean> {
  const { data, error } = await supabase.from('messages').select('id').eq('client_msg_id', clientMessageId).maybeSingle();
  return !error && !!data?.id;
}

async function retryWithBackoff<T>(fn: () => Promise<T>, retries = MAX_RETRIES): Promise<T> {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt === retries - 1) throw err;
      await new Promise(r => setTimeout(r, Math.pow(2, attempt) * 1000));
    }
  }
  throw new Error('unreachable');
}

export interface Profile {
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface Conversation {
  id: string;
  created_at: string;
  updated_at: string;
  other_user: Profile | null;
  last_message: Message | null;
  unread_count: number;
  is_group?: boolean;
  group_name?: string;
  group_avatar?: string | null;
  participants?: Profile[];
  messages_policy?: string;
  is_admin?: boolean;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  created_at: string;
  is_read: boolean;
  delivered_at?: string | null;
  read_at?: string | null;
  message_type?: 'text' | 'image' | 'file' | 'video' | 'audio' | 'shared_activity' | 'shared_quiz';
  status?: 'sending' | 'sent' | 'delivered' | 'read';
  reply_to_id?: string | null;
  is_edited?: boolean;
  is_deleted?: boolean;
  reactions?: Record<string, string[]>;
  image_url?: string | null;
  file_url?: string | null;
  file_name?: string | null;
  file_size?: number | null;
  file_type?: string | null;
  group_name?: string;
  shared_activity_id?: string | null;
  shared_quiz_id?: string | null;
  forwarded_from?: {
    message_id: string;
    sender_id: string;
    sender_name: string | null;
    conversation_id: string;
    forwarded_at: string;
  } | null;
}

const MESSAGES_PAGE_SIZE = 50;
const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function useChat() {
  const { user } = useAuth();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversation, setActiveConversation] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const convIdsRef = useRef<string[]>([]);
  const msgBroadcastRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const fetchGenRef = useRef(0);
  const messagesFetchGenRef = useRef(0);
  const messagesCursorRef = useRef<{ created_at: string; id: string } | null>(null);
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const [markingRead, setMarkingRead] = useState<Set<string>>(new Set());
  const [staleUnread, setStaleUnread] = useState(false);
  const markReadQueue = useRef<Array<{ conversationId: string; userId: string; resolve: () => void }>>([]);
  const markReadProcessing = useRef(false);
  const activeConvRef = useRef<string | null>(null);
  const messagesRef = useRef<Message[]>([]);
  // Latest-closure handle for markActiveRead, so the long-lived realtime
  // handlers (created once per user) trigger mark-read without their
  // channels being torn down whenever the callback identity changes.
  const markActiveReadRef =
    useRef<((conversationId: string, senderId?: string) => void) | null>(null);
  // Which unread_count_a/b slot is mine, per DM — maps realtime
  // `conversations` updates onto the sidebar badge.
  const mySlotRef = useRef<Record<string, 'a' | 'b'>>({});
  const [globalChannelStatus, setGlobalChannelStatus] = useState<string>('idle');
  const [globalInsertCount, setGlobalInsertCount] = useState(0);
  type OfflineItem = { conversationId: string; clientMessageId: string } & (
    | { kind: 'text'; content: string; replyToId?: string | null }
    | { kind: 'image'; imageUrl: string }
    | { kind: 'file'; fileUrl: string; fileName: string; fileSize: number; fileType: string }
    | { kind: 'voice'; blob: Blob; senderId: string; duration: number }
    | {
        kind: 'forward';
        content: string;
        messageType: 'text' | 'image' | 'file' | 'video' | 'audio' | 'shared_activity' | 'shared_quiz';
        imageUrl?: string | null;
        fileUrl?: string | null;
        fileName?: string | null;
        fileSize?: number | null;
        fileType?: string | null;
        sharedActivityId?: string | null;
        sharedQuizId?: string | null;
        forwardedFrom: NonNullable<Message['forwarded_from']>;
      }
  );
  const offlineQueueRef = useRef<OfflineItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const channelReadyRef = useRef(false);
  // Messages deleted-for-me on THIS device (localStorage-backed).
  const hiddenMsgIdsRef = useRef<Set<string>>(new Set());
  // Shared by realtime INSERT / broadcast paths so one incoming message
  // can't increment the unread badge through more than one delivery path.
  const seenIncomingRef = useRef<Set<string>>(new Set());

  const conversationsRef = useRef<Conversation[]>([]);
  // Keep refs in sync with state
  useEffect(() => {
    activeConvRef.current = activeConversation;
  }, [activeConversation]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  // Deleted-for-me messages live in localStorage so they stay hidden after
  // reloads (this device only — other devices still show the message).
  useEffect(() => {
    if (!user) {
      hiddenMsgIdsRef.current = new Set();
      return;
    }
    try {
      const raw = localStorage.getItem(`jupeb-hidden-msgs-${user.id}`);
      hiddenMsgIdsRef.current = raw ? new Set<string>(JSON.parse(raw) as string[]) : new Set();
    } catch {
      hiddenMsgIdsRef.current = new Set();
    }
  }, [user]);

  const hideMessage = useCallback((messageId: string) => {
    const set = hiddenMsgIdsRef.current;
    set.add(messageId);
    if (set.size > 500) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
    try {
      if (user) localStorage.setItem(`jupeb-hidden-msgs-${user.id}`, JSON.stringify([...set]));
    } catch { /* storage unavailable */ }

    const target = messagesRef.current.find(m => m.id === messageId);
    setMessages(prev => prev.filter(m => m.id !== messageId));
    setConversations(prev => prev.map(c => {
      if (target && c.id !== target.conversation_id) return c;
      let next = c;
      if (!target && c.last_message?.id === messageId) {
        // Unknown origin — still drop it from the preview if it matched.
        const remaining = messagesRef.current.filter(m => m.id !== messageId);
        next = { ...c, last_message: remaining[remaining.length - 1] ?? null };
      }
      if (target) {
        if (c.last_message?.id === messageId) {
          const remaining = messagesRef.current.filter(m => m.id !== messageId && m.conversation_id === c.id);
          next = { ...next, last_message: remaining[remaining.length - 1] ?? null };
        }
        if (target.sender_id !== user?.id && !target.is_read && next.unread_count > 0) {
          next = { ...next, unread_count: next.unread_count - 1 };
        }
      }
      return next;
    }));
  }, [user]);

  const broadcastRead = useCallback((conversationId: string) => {
    if (!user?.id) return;
    try {
      broadcastRef.current?.postMessage({ type: 'read', conversationId });
    } catch {
      /* silently fail */
    }
  }, [user?.id]);

  // Returns true only the FIRST time an incoming message id is seen, so
  // realtime and broadcast can both deliver the message, but only one of
  // them increments the unread counter.
  const markIncomingSeen = useCallback((id: string): boolean => {
    const seen = seenIncomingRef.current;
    if (seen.has(id)) return false;
    seen.add(id);
    if (seen.size > 1000) {
      const oldest = seen.values().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    return true;
  }, []);

  const processMarkReadQueue = useCallback(async () => {
    if (markReadProcessing.current) return;
    markReadProcessing.current = true;
    while (markReadQueue.current.length > 0) {
      const item = markReadQueue.current.shift()!;
      try {
        // The old client-side UPDATE of messages.is_read is gone: RLS only
        // lets you update your own rows, so it silently matched 0 rows.
        // mark_conversation_read (SECURITY DEFINER) now flips is_read for
        // the caller, and the on_message_read trigger fills read_at /
        // delivered_at.
        await retryWithBackoff(async () => {
          const { error: rpcErr } = await supabase
            .rpc('mark_conversation_read', {
              p_conversation_id: item.conversationId,
              p_user_id: item.userId,
            });
          if (rpcErr) throw rpcErr;
        });
        setConversations(prev => prev.map(c =>
          c.id === item.conversationId ? { ...c, unread_count: 0 } : c
        ));
        broadcastRead(item.conversationId);
        // Cross-client receipt: the moment this reader has entered the
        // conversation, tell whoever is viewing that thread — the peer's
        // double-tick turns blue instantly instead of waiting for the
        // the postgres UPDATE event is the authoritative read-receipt source.
        try {
          msgBroadcastRef.current?.send({
            type: 'broadcast',
            event: 'read',
            payload: {
              conversationId: item.conversationId,
              readerId: item.userId,
              at: new Date().toISOString(),
            },
          });
        } catch { /* the next successful realtime subscription reconciles missed updates */ }
      } catch (err) {
        console.error('Mark-read failed after retries, badge unchanged:', err);
      } finally {
        setMarkingRead(prev => { const next = new Set(prev); next.delete(item.conversationId); return next; });
      }
      item.resolve();
    }
    markReadProcessing.current = false;
  }, [broadcastRead]);

  const enqueueMarkRead = useCallback((conversationId: string, userId: string) => {
    setMarkingRead(prev => new Set(prev).add(conversationId));
    return new Promise<void>((resolve) => {
      const alreadyQueued = markReadQueue.current.some(item => item.conversationId === conversationId);
      if (!alreadyQueued) {
        markReadQueue.current.push({ conversationId, userId, resolve });
      } else {
        resolve();
      }
      processMarkReadQueue();
    });
  }, [processMarkReadQueue]);

  // The "entered the conversation page" rule, in one place: anything that
  // arrives while the user is VIEWING that conversation is read on arrival,
  // and nothing else ever is. Messages in background conversations keep
  // accumulating unread until openConversation runs the same RPC.
  const markActiveRead = useCallback((conversationId: string, senderId?: string) => {
    if (!user) return;
    if (!shouldMarkReadOnArrival({
      conversationId,
      senderId: senderId ?? '',
      activeConversationId: activeConvRef.current,
      selfId: user.id,
    })) return;
    void enqueueMarkRead(conversationId, user.id);
  }, [user, enqueueMarkRead]);
  markActiveReadRef.current = markActiveRead;

  const saveUnreadCache = useCallback((counts: Record<string, number>, total: number) => {
    if (!user?.id) return;
    try {
      localStorage.setItem(`${UNREAD_CACHE_KEY_PREFIX}${user.id}`, JSON.stringify({
        timestamp: Date.now(),
        counts,
        total,
      }));
    } catch { /* storage full or unavailable */ }
  }, [user?.id]);

  const loadUnreadCache = useCallback((): { counts: Record<string, number>; total: number } | null => {
    if (!user?.id) return null;
    try {
      const raw = localStorage.getItem(`${UNREAD_CACHE_KEY_PREFIX}${user.id}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!Number.isFinite(parsed.timestamp) || Date.now() - parsed.timestamp > CACHE_TTL) return null;
      return {
        counts: parsed.counts && typeof parsed.counts === 'object' ? parsed.counts : {},
        total: Number.isFinite(parsed.total) ? parsed.total : 0,
      };
    } catch { return null; }
  }, [user?.id]);

  const totalUnreadCount = useMemo(
    () => conversations.filter(c => c.unread_count > 0).length,
    [conversations],
  );

  const fetchConversations = useCallback(async () => {
    if (!user) return;
    const gen = ++fetchGenRef.current;
    setLoading(true);
    try {
      const { data: participantData } = await supabase
        .from('conversation_participants')
        .select('conversation_id')
        .eq('user_id', user.id);

      if (!participantData?.length) {
        // Membership is empty — reset the id list too, so consumers checking
        // convIdsRef (e.g. the removed-from-conversation realtime handler)
        // don't act on stale membership.
        convIdsRef.current = [];
        setConversations([]);
        setLoading(false);
        return;
      }

      const convIds = participantData.map(p => p.conversation_id);
      convIdsRef.current = convIds;

      const { data: convData } = await supabase
        .from('conversations')
        .select('id, created_at, updated_at, unread_count_a, unread_count_b, group_name, group_avatar, messages_policy')
        .in('id', convIds)
        .order('updated_at', { ascending: false });

      if (!convData) {
        setConversations([]);
        setLoading(false);
        return;
      }

      const { data: allParticipants } = await supabase
        .from('conversation_participants')
        .select('conversation_id, user_id, is_admin')
        .in('conversation_id', convIds);

      const participantsByConv = new Map<string, string[]>();
      const adminMap = new Map<string, boolean>();
      for (const p of allParticipants ?? []) {
        const list = participantsByConv.get(p.conversation_id) ?? [];
        list.push(p.user_id);
        participantsByConv.set(p.conversation_id, list);
        if (p.user_id === user.id && p.is_admin) {
          adminMap.set(p.conversation_id, true);
        }
      }
      for (const [convId, ids] of participantsByConv) {
        ids.sort();
      }

      const allUserIds = new Set<string>();
      for (const userIds of participantsByConv.values()) {
        for (const uid of userIds) allUserIds.add(uid);
      }

      const { data: allProfiles } = await supabase
        .from('profiles')
        .select('user_id, display_name, avatar_url')
        .in('user_id', [...allUserIds]);

      const profileMap = new Map<string, Profile>();
      for (const p of (allProfiles ?? []) as Profile[]) {
        profileMap.set(p.user_id, p);
      }

      const lastMsgByConv = new Map<string, Message>();
      // Single bounded query instead of one round-trip per conversation.
      const { data: recentMsgs } = await supabase
        .from('messages')
        .select('id, conversation_id, content, created_at, sender_id, message_type, is_deleted, is_read, delivered_at, read_at, image_url, file_url, file_name, file_size, file_type, reply_to_id, is_edited, reactions, forwarded_from, shared_activity_id, shared_quiz_id')
        .in('conversation_id', convIds)
        .order('created_at', { ascending: false })
        .limit(500);
      for (const m of recentMsgs ?? []) {
        if (!lastMsgByConv.has(m.conversation_id)) {
          lastMsgByConv.set(m.conversation_id, m as Message);
        }
      }

      const unreadCountMap = new Map<string, number>();
      for (const conv of convData) {
        const convParticipants = participantsByConv.get(conv.id) ?? [];
        const isGroup = convParticipants.length > 2;
        if (isGroup) {
          continue;
        }
        const partA = convParticipants.length >= 1 ? convParticipants[0] : null;
        const partB = convParticipants.length >= 2 ? convParticipants[1] : null;
        if (user.id === partA) {
          unreadCountMap.set(conv.id, conv.unread_count_a);
          mySlotRef.current[conv.id] = 'a';
        } else if (user.id === partB) {
          unreadCountMap.set(conv.id, conv.unread_count_b);
          mySlotRef.current[conv.id] = 'b';
        }
      }

      const groupConvIds = convData
        .filter(conv => (participantsByConv.get(conv.id) ?? []).length > 2)
        .map(conv => conv.id);
      if (groupConvIds.length > 0) {
        const { data: groupUnreadData } = await supabase
          .rpc('get_unread_counts', { p_user_id: user.id });
        for (const row of (groupUnreadData ?? []) as { conversation_id: string; count: number }[]) {
          unreadCountMap.set(row.conversation_id, Number(row.count));
        }
      }

      const enriched: Conversation[] = convData.map((conv) => {
        const convParticipantIds = participantsByConv.get(conv.id) ?? [];
        const isGroup = convParticipantIds.length > 2;
        const otherParticipantIds = convParticipantIds.filter(pid => pid !== user.id);
        const otherUser = otherParticipantIds.length > 0 ? profileMap.get(otherParticipantIds[0]) ?? null : null;
        const lastMsg = lastMsgByConv.get(conv.id) ?? null;
        const unreadCount = unreadCountMap.get(conv.id) ?? 0;
        const groupName = isGroup ? conv.group_name : undefined;
        const groupAvatar = isGroup ? conv.group_avatar : undefined;
        const participants = convParticipantIds
          .map(pid => profileMap.get(pid))
          .filter(Boolean) as Profile[];

        return {
          ...conv,
          other_user: otherUser,
          last_message: lastMsg,
          unread_count: unreadCount,
          is_group: isGroup,
          group_name: groupName,
          group_avatar: groupAvatar,
          participants,
          messages_policy: (conv as Record<string, unknown>).messages_policy as string | undefined,
          is_admin: adminMap.get(conv.id) ?? false,
        };
      });
      enriched.sort((a, b) => {
        const aTime = a.last_message?.created_at;
        const bTime = b.last_message?.created_at;
        if (!aTime && !bTime) return 0;
        if (!aTime) return 1;
        if (!bTime) return -1;
        return bTime.localeCompare(aTime);
      });

      if (gen === fetchGenRef.current) {
        setConversations(enriched);
        setStaleUnread(false);
        const cacheCounts: Record<string, number> = {};
        let total = 0;
        for (const c of enriched) {
          cacheCounts[c.id] = c.unread_count;
          total += c.unread_count;
        }
        saveUnreadCache(cacheCounts, total);
      }
    } catch (err) {
      console.error('Error fetching conversations:', err);
      if (gen === fetchGenRef.current) {
        const cached = loadUnreadCache();
        if (cached && conversations.length > 0) {
          setConversations(prev => prev.map(c => ({
            ...c,
            unread_count: cached.counts[c.id] ?? c.unread_count,
          })));
        }
        if (cached && cached.total > 0) {
          setStaleUnread(true);
        }
      }
    }
    if (gen === fetchGenRef.current) {
      setLoading(false);
    }
  }, [user, loadUnreadCache, saveUnreadCache]);

  const fetchMessages = useCallback(async (conversationId: string, loadMore = false) => {
    const gen = ++messagesFetchGenRef.current;
    setMessagesLoading(true);

    // Never send malformed route parameters (for example, "undefined") to
    // PostgREST as UUID filters. Those were surfacing as a misleading
    // "Failed to load messages" toast after Discover tried to open a DM.
    if (!CONVERSATION_ID_PATTERN.test(conversationId)) {
      console.warn('[useChat] Refusing to load a conversation with an invalid id:', conversationId);
      setMessages([]);
      setHasMoreMessages(false);
      setMessagesLoading(false);
      return;
    }
    if (!loadMore) {
      messagesCursorRef.current = null;
      setHasMoreMessages(true);
    }

    let query = supabase
      .from('messages')
      .select('id, conversation_id, content, created_at, sender_id, message_type, is_deleted, is_read, delivered_at, read_at, image_url, file_url, file_name, file_size, file_type, reply_to_id, is_edited, reactions, forwarded_from, shared_activity_id, shared_quiz_id')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(MESSAGES_PAGE_SIZE);

    if (loadMore && messagesCursorRef.current) {
      const cursor = messagesCursorRef.current;
      query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
    }

    const { data, error } = await query;

    // An older request can finish after the user has opened another DM or
    // after a newer retry has started. Ignore stale success AND failure
    // results so they cannot show a false load-error toast or hide the active
    // conversation's loading indicator.
    if (gen !== messagesFetchGenRef.current) return;

    if (error) {
      console.error('Error fetching messages:', error);
      toast.error('Could not load this conversation. Check your connection and try again.');
      setMessagesLoading(false);
      return;
    }

    const msgs = (data || []) as Message[];

    if (msgs.length < MESSAGES_PAGE_SIZE) {
      setHasMoreMessages(false);
    }

    if (msgs.length > 0) {
      const lastMsg = msgs[msgs.length - 1];
      messagesCursorRef.current = { created_at: lastMsg.created_at, id: lastMsg.id };
    }

    if (gen === messagesFetchGenRef.current) {
      // Drop messages the user deleted-for-me on this device.
      const visible = msgs.filter(m => !hiddenMsgIdsRef.current.has(m.id));
      setMessages(prev => {
        if (loadMore) {
          const existingIds = new Set(prev.map(m => m.id));
          const newMsgs = visible.filter(m => !existingIds.has(m.id));
          return [...prev, ...newMsgs.reverse()].sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          );
        }
        return visible.reverse();
      });
    }

    setMessagesLoading(false);

    if (user && !loadMore) {
      enqueueMarkRead(conversationId, user.id);
    }
  }, [user, enqueueMarkRead]);

  const loadMoreMessages = useCallback(() => {
    if (!activeConversation || loadingMore || !hasMoreMessages) return;
    setLoadingMore(true);
    fetchMessages(activeConversation, true).finally(() => setLoadingMore(false));
  }, [activeConversation, loadingMore, hasMoreMessages, fetchMessages]);

  useEffect(() => {
    if (!user) return;

    let retryCount = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let activeGlobalChannel: ReturnType<typeof supabase.channel> | null = null;
    let disposed = false;

    const createGlobalChannel = () => {
      if (disposed || activeGlobalChannel) return;

      const channel = supabase
        .channel(`chat-global-${user.id}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'messages', filter: `sender_id=neq.${user.id}` },
          (payload) => {
            const newMsg = payload.new as Message;
            setGlobalInsertCount(prev => prev + 1);
            debug('[Realtime] chat-global INSERT:', newMsg.id, 'conv:', newMsg.conversation_id, 'sender:', newMsg.sender_id);
            if (newMsg.sender_id === user.id) return;

            window.dispatchEvent(new CustomEvent('chat-new-message', {
              detail: { message: newMsg },
            }));

            if (!convIdsRef.current.includes(newMsg.conversation_id)) return;

            const firstIncoming = markIncomingSeen(newMsg.id);
            const currentConv = activeConvRef.current;
            if (newMsg.conversation_id === currentConv) {
              setMessages(prev =>
                prev.some(m => m.id === newMsg.id)
                  ? prev
                  : [...prev, newMsg].sort(
                      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                    )
              );
              // Viewing this conversation + fresh incoming = read on arrival;
              // the sender gets the blue double-tick via the UPDATE event and
              // the `read` broadcast fired when the RPC commits.
              if (firstIncoming) markActiveReadRef.current?.(newMsg.conversation_id, newMsg.sender_id);
            }
            setConversations(prev => {
              const updated = prev.map(c =>
                c.id === newMsg.conversation_id
                  ? { ...c, unread_count: c.id === currentConv ? 0 : c.unread_count + (firstIncoming ? 1 : 0), last_message: newMsg }
                  : c
              );
              return updated.sort((a, b) => {
                const aTime = a.last_message?.created_at;
                const bTime = b.last_message?.created_at;
                if (!aTime && !bTime) return 0;
                if (!aTime) return 1;
                if (!bTime) return -1;
                return bTime.localeCompare(aTime);
              });
            });
          }
        )
        .on(
          'postgres_changes',
          { event: 'DELETE', schema: 'public', table: 'messages', filter: `sender_id=neq.${user.id}` },
          // RLS trims payload.old to the PK — sender/conversation/unread are
          // never present. The server-side sender filter (needs replica
          // identity full) already guarantees this is someone else's
          // hard-deleted message: treat it as a signal and reconcile the
          // list so unread counts and previews correct themselves.
          () => {
            (async () => {
              try {
                await fetchConversations();
              } catch {
                // network error — keep UI running
              }
            })();
          }
        )
        .on(
          // No sender filter: the author must receive updates to THEIR rows —
          // read receipts (is_read/read_at), reactions and edits made by the
          // other side. The old `sender_id=neq.me` filter blocked all three.
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'messages' },
          (payload) => {
            // payload.old is PK-only under RLS (documented) — read all state
            // from new.
            const newMsg = payload.new as Message & { is_deleted: boolean };
            if (!convIdsRef.current.includes(newMsg.conversation_id)) return;
            if (newMsg.sender_id !== user.id && newMsg.is_deleted && !newMsg.is_read) {
              setConversations(prev => prev.map(c =>
                c.id === newMsg.conversation_id && c.unread_count > 0
                  ? { ...c, unread_count: c.unread_count - 1 }
                  : c
              ));
            }
            if (newMsg.conversation_id === activeConvRef.current) {
              setMessages(prev => prev.map(m =>
                m.id === newMsg.id
                  ? {
                      ...m,
                      is_read: newMsg.is_read,
                      read_at: newMsg.read_at,
                      delivered_at: newMsg.delivered_at,
                      is_deleted: newMsg.is_deleted,
                      content: newMsg.is_deleted ? '' : newMsg.content,
                      reactions: newMsg.reactions ?? m.reactions,
                      is_edited: newMsg.is_edited,
                    }
                  : m
              ));
            }
          }
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'conversation_participants', filter: `user_id=eq.${user.id}` },
          () => {
            fetchConversations();
          }
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'conversations' },
          (payload) => {
            const updated = payload.new as {
              id: string; group_name?: string | null; group_avatar?: string | null;
              messages_policy?: string; updated_at?: string;
              unread_count_a?: number; unread_count_b?: number;
            };
            if (!convIdsRef.current.includes(updated.id)) return;
            // Group renames / avatar / policy changes apply instantly —
            // previously they stayed stale until a full reload.
            const slot = mySlotRef.current[updated.id];
            setConversations(prev => prev.map(c => {
              if (c.id !== updated.id) return c;
              const merged = {
                ...c,
                group_name: updated.group_name ?? c.group_name,
                group_avatar: updated.group_avatar ?? c.group_avatar,
                messages_policy: updated.messages_policy ?? c.messages_policy,
                updated_at: updated.updated_at ?? c.updated_at,
              };
              // DM badge follows the server slot live: mark_conversation_read
              // (this device, another tab, or any other client of mine)
              // zeroes unread_count_a/b and the bubble must go without
              // waiting for a refetch. min() makes this a strictly-clearing
              // signal so it can never double-count against the INSERT
              // path's own +1 when a new message bumps the slot.
              const mine = slot === 'a' ? updated.unread_count_a
                : slot === 'b' ? updated.unread_count_b
                : undefined;
              if (typeof mine === 'number') {
                merged.unread_count = Math.min(mine, c.unread_count);
              }
              return merged;
            }));
          }
        )
        .on(
          'postgres_changes',
          { event: 'DELETE', schema: 'public', table: 'conversation_participants', filter: `user_id=eq.${user.id}` },
          (payload) => {
            const old = payload.old as { id?: string };
            if (!old.id) return;
            // RLS trims payload.old to the PK — conversation_id is never
            // present on DELETE. The user_id filter already guarantees it's
            // MY row, so reconcile the whole list (it drops the conversation
            // from the desktop sidebar immediately — previously only mobile
            // refreshed), then close the active view if I'm no longer a
            // member.
            debug('[Realtime] removed from a conversation (participant row):', old.id);
            void (async () => {
              try {
                await fetchConversations();
              } catch {
                // network error — keep UI running
              }
              const active = activeConvRef.current;
              if (active && !convIdsRef.current.includes(active)) {
                debug('[Realtime] no longer member of active conversation:', active);
                setActiveConversation(null);
                setMessages([]);
              }
            })();
          }
        )
        .on(
          'postgres_changes',
          { event: 'DELETE', schema: 'public', table: 'conversations' },
          (payload) => {
            const old = payload.old as { id?: string };
            if (!old.id) return;
            debug('[Realtime] conversation deleted:', old.id);
            setConversations(prev => prev.filter(c => c.id !== old.id));
            convIdsRef.current = convIdsRef.current.filter(id => id !== old.id);
            if (activeConvRef.current === old.id) {
              setActiveConversation(null);
              setMessages([]);
            }
          }
        )
        .subscribe((status, err) => {
          if (disposed || activeGlobalChannel !== channel) return;
          setGlobalChannelStatus(status);
          debug('[Realtime] chat-global status:', status);
          if (status === 'SUBSCRIBED') {
            if (retryTimer) {
              clearTimeout(retryTimer);
              retryTimer = null;
            }
            retryCount = 0;
            void fetchConversations();
            // Reconcile the active thread once after every connection/reconnect.
            // This closes any realtime gap without a background polling loop.
            const active = activeConvRef.current;
            if (active) void fetchMessages(active);
          } else if (
            status === 'CHANNEL_ERROR' ||
            status === 'TIMED_OUT' ||
            status === 'CLOSED'
          ) {
            if (activeGlobalChannel !== channel || disposed) return;
            console.warn('[useChat] global realtime channel reconnecting:', status, err);
            activeGlobalChannel = null;
            const delay = Math.min(1500 * Math.pow(1.7, retryCount), 30000);
            retryCount++;
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = setTimeout(() => {
              retryTimer = null;
              void Promise.resolve(supabase.removeChannel(channel)).catch(() => {});
              createGlobalChannel();
            }, delay + Math.floor(Math.random() * 500));
          } else {
            debugWarn('[realtime] chat-global status:', status, err);
          }
        });

      activeGlobalChannel = channel;
      return channel;
    };

    createGlobalChannel();

    let msgBroadcastRetry = 0;
    let msgBroadcastTimer: ReturnType<typeof setTimeout> | undefined;
    // Mutable holder so cleanup always removes the latest resubscribed channel.
    const msgBroadcastBox: { current: ReturnType<typeof supabase.channel> | null } = { current: null };
    const createMsgBroadcast = () => {
      let handledFailure = false;
      const ch = supabase
        .channel('msg-broadcast', { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'msg' }, (payload) => {
        if (disposed || (msgBroadcastBox.current && msgBroadcastBox.current !== ch)) return;
        const newMsg = payload.payload.message as Message;
        if (newMsg.sender_id === user.id) return;
        const firstIncoming = markIncomingSeen(newMsg.id);
        if (!convIdsRef.current.includes(newMsg.conversation_id)) {
void (async () => {
            try {
              await fetchConversations();
            } catch {
              // network error – keep UI running
            }
            if (convIdsRef.current.includes(newMsg.conversation_id)) {
              const currentConv = activeConvRef.current;
              if (newMsg.conversation_id === currentConv) {
                setMessages(prev =>
                  prev.some(m => m.id === newMsg.id)
                    ? prev
                    : [...prev, newMsg].sort(
                        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                      )
                );
                if (firstIncoming) markActiveReadRef.current?.(newMsg.conversation_id, newMsg.sender_id);
                setConversations(prev => prev.map(c =>
                  c.id === newMsg.conversation_id ? { ...c, unread_count: 0, last_message: newMsg as Message } : c
                ));
              } else {
                setConversations(prev => prev.map(c =>
                  c.id === newMsg.conversation_id
                    ? { ...c, unread_count: c.unread_count + (firstIncoming ? 1 : 0), last_message: newMsg as Message }
                    : c
                ));
              }
            }
          });
          return;
        }
        const currentConv = activeConvRef.current;
        if (newMsg.conversation_id === currentConv) {
          setMessages(prev =>
            prev.some(m => m.id === newMsg.id)
              ? prev
              : [...prev, newMsg].sort(
                  (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                )
          );
          if (firstIncoming) markActiveReadRef.current?.(newMsg.conversation_id, newMsg.sender_id);
          setConversations(prev => prev.map(c =>
            c.id === newMsg.conversation_id ? { ...c, unread_count: 0, last_message: newMsg as Message } : c
          ));
        } else {
          setConversations(prev => prev.map(c =>
            c.id === newMsg.conversation_id
              ? { ...c, unread_count: c.unread_count + (firstIncoming ? 1 : 0), last_message: newMsg as Message }
              : c
          ));
        }
      })
      .on('broadcast', { event: 'read' }, (payload) => {
        if (disposed || (msgBroadcastBox.current && msgBroadcastBox.current !== ch)) return;
        const p = payload.payload as { conversationId?: string; readerId?: string; at?: string };
        const conversationId = p?.conversationId;
        const readerId = p?.readerId;
        // The recipient's client announces "I have entered this thread" the
        // instant mark_conversation_read commits. Only the thread we are
        // actively viewing reacts; everyone else reconciles via the
        // postgres UPDATE event and the reconnect snapshot.
        if (!conversationId || !readerId || readerId === user.id) return;
        if (conversationId !== activeConvRef.current) return;
        const at = p.at || new Date().toISOString();
        setMessages(prev => applyPeerReadBroadcast(prev, {
          conversationId,
          readerId,
          selfId: user.id,
          readAt: at,
        }));
      })
      .subscribe((status) => {
        if (disposed || handledFailure || (msgBroadcastBox.current && msgBroadcastBox.current !== ch)) return;
        if (status === 'SUBSCRIBED') {
          msgBroadcastRef.current = ch;
          msgBroadcastRetry = 0;
        } else if (status === 'CHANNEL_ERROR' || status === 'CLOSED' || status === 'TIMED_OUT') {
          // removeChannel() emits CLOSED synchronously while tearing the
          // channel down. The per-channel guard stops that re-entrant callback
          // from scheduling a second resubscribe behind the replacement.
          handledFailure = true;
          debugWarn('[realtime] msg-broadcast', status, '- scheduling resubscribe');
          // The Postgres Changes channel covers new messages; keep this broadcast channel retrying quietly
          // with capped backoff instead of dying silently.
          clearTimeout(msgBroadcastTimer);
          const delay = Math.min(3000 * Math.pow(1.5, msgBroadcastRetry++), 30000);
          msgBroadcastTimer = setTimeout(() => {
            if (disposed) return;
            if (msgBroadcastBox.current === ch) {
              msgBroadcastBox.current = null;
              msgBroadcastRef.current = null;
            }
            void Promise.resolve(supabase.removeChannel(ch)).catch(() => {});
            const replacement = createMsgBroadcast();
            msgBroadcastBox.current = replacement;
            // Point sends at the replacement right away; unacked sends buffer
            // until its join completes instead of dying with the old channel.
            msgBroadcastRef.current = replacement;
          }, delay + Math.random() * 1000);
        }
      });
      return ch;
    };

    const msgBroadcast = createMsgBroadcast();
    msgBroadcastBox.current = msgBroadcast;
    msgBroadcastRef.current = msgBroadcast;

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      clearTimeout(msgBroadcastTimer);
      if (activeGlobalChannel) void Promise.resolve(supabase.removeChannel(activeGlobalChannel)).catch(() => {});
      activeGlobalChannel = null;
      if (msgBroadcastBox.current) void Promise.resolve(supabase.removeChannel(msgBroadcastBox.current)).catch(() => {});
      msgBroadcastRef.current = null;
    };
  }, [user, fetchConversations, fetchMessages, markIncomingSeen]);

  useEffect(() => {
    if (!user?.id) {
      broadcastRef.current?.close();
      broadcastRef.current = null;
      return;
    }

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(`${CROSS_TAB_CHANNEL_PREFIX}${user.id}`);
      broadcastRef.current = channel;
      channel.onmessage = (event) => {
        if (event.data?.type === 'read') {
          setConversations(prev => prev.map(c =>
            c.id === event.data.conversationId ? { ...c, unread_count: 0 } : c
          ));
        }
      };
    } catch { /* BroadcastChannel not available */ }
    return () => {
      channel?.close();
      if (broadcastRef.current === channel) broadcastRef.current = null;
    };
  }, [user?.id]);

  const openConversation = useCallback(async (conversationId: string) => {
    if (!CONVERSATION_ID_PATTERN.test(conversationId)) {
      console.warn('[useChat] Ignoring an invalid conversation route parameter:', conversationId);
      setActiveConversation(null);
      setMessages([]);
      setHasMoreMessages(false);
      setMessagesLoading(false);
      toast.error('This chat link is invalid. Open the person’s profile and tap Message again.');
      return;
    }
    setActiveConversation(conversationId);
    setMessages([]);
    setHasMoreMessages(true);
    messagesCursorRef.current = null;
    // Optimistically clear the badge so it never flashes stale counts
    // while fetchMessages/fetchConversations race the mark-read RPC.
    setConversations(prev => prev.map(c =>
      c.id === conversationId ? { ...c, unread_count: 0 } : c
    ));
    await fetchMessages(conversationId);
    fetchConversations();
  }, [fetchMessages, fetchConversations]);

  const trySendItem = useCallback(async (item: OfflineItem): Promise<boolean> => {
    if (!user) return false;
    if (item.kind === 'text') {
      const { data, error } = await supabase.from('messages').insert({
        conversation_id: item.conversationId,
        sender_id: user.id,
        content: item.content.trim(),
        message_type: 'text',
        reply_to_id: item.replyToId || null,
        client_msg_id: item.clientMessageId,
      }).select();
      if (error) return error.code === '23505' && await alreadyPersistedMessage(item.clientMessageId);
      if (data?.[0]) {
        msgBroadcastRef.current?.send({
          type: 'broadcast', event: 'msg', payload: { message: data[0] },
        });
      }
      return true;
    }
    if (item.kind === 'forward') {
      const { data, error } = await supabase.from('messages').insert({
        conversation_id: item.conversationId,
        sender_id: user.id,
        content: item.content,
        message_type: item.messageType,
        image_url: item.imageUrl ?? null,
        file_url: item.fileUrl ?? null,
        file_name: item.fileName ?? null,
        file_size: item.fileSize ?? null,
        file_type: item.fileType ?? null,
        shared_activity_id: item.sharedActivityId ?? null,
        shared_quiz_id: item.sharedQuizId ?? null,
        forwarded_from: item.forwardedFrom,
        client_msg_id: item.clientMessageId,
      }).select();
      if (error) return error.code === '23505' && await alreadyPersistedMessage(item.clientMessageId);
      if (data?.[0]) {
        msgBroadcastRef.current?.send({
          type: 'broadcast', event: 'msg', payload: { message: data[0] },
        });
      }
      return true;
    }
    if (item.kind === 'image') {
      const { data, error } = await supabase.from('messages').insert({
        conversation_id: item.conversationId,
        sender_id: user.id,
        content: '',
        message_type: 'image',
        image_url: item.imageUrl,
        client_msg_id: item.clientMessageId,
      }).select();
      if (error) return error.code === '23505' && await alreadyPersistedMessage(item.clientMessageId);
      if (data?.[0]) {
        msgBroadcastRef.current?.send({
          type: 'broadcast', event: 'msg', payload: { message: data[0] },
        });
      }
      return true;
    }
    if (item.kind === 'file') {
      const mt = item.fileType.startsWith('video/') ? 'video' : item.fileType.startsWith('audio/') ? 'audio' : 'file';
      const { data, error } = await supabase.from('messages').insert({
        conversation_id: item.conversationId,
        sender_id: user.id,
        content: item.fileName,
        message_type: mt,
        file_url: item.fileUrl,
        file_name: item.fileName,
        file_size: item.fileSize,
        file_type: item.fileType,
        client_msg_id: item.clientMessageId,
      }).select();
      if (error) return error.code === '23505' && await alreadyPersistedMessage(item.clientMessageId);
      if (data?.[0]) {
        msgBroadcastRef.current?.send({
          type: 'broadcast', event: 'msg', payload: { message: data[0] },
        });
      }
      return true;
    }
    if (item.kind === 'voice') {
      try {
        const ext = getVoiceNoteFileExtension(item.blob.type);
        // Keep the same storage object and message ID across every offline retry.
        const filePath = `${item.senderId}/voice-notes/${item.conversationId}/voice_${item.clientMessageId}.${ext}`;

        const { error: uploadError } = await supabase.storage
          .from('chat-files')
          .upload(filePath, item.blob, {
            contentType: item.blob.type || 'application/octet-stream',
            cacheControl: '3600',
          });
        if (uploadError && !isDuplicateStorageUploadError(uploadError)) return false;

        const { data: { publicUrl } } = supabase.storage
          .from('chat-files')
          .getPublicUrl(filePath);

        const { data, error } = await supabase.from('messages').insert({
          conversation_id: item.conversationId,
          sender_id: item.senderId,
          content: `Voice note ${formatVoiceNoteDuration(item.duration)}`,
          message_type: 'audio',
          file_url: publicUrl,
          file_name: 'Voice note',
          file_type: item.blob.type || 'application/octet-stream',
          file_size: item.blob.size,
          client_msg_id: item.clientMessageId,
        }).select();

        if (error) {
          if ((error as { code?: string }).code !== '23505') return false;
          // The previous attempt may have inserted successfully but lost its
          // response. Reconcile by the stable client ID instead of sending twice.
          const { data: existing, error: lookupError } = await supabase
            .from('messages')
            .select('*')
            .eq('client_msg_id', item.clientMessageId)
            .maybeSingle();
          if (lookupError || !existing) return false;
          msgBroadcastRef.current?.send({
            type: 'broadcast', event: 'msg', payload: { message: existing },
          });
          return true;
        }

        if (data?.[0]) {
          msgBroadcastRef.current?.send({
            type: 'broadcast', event: 'msg', payload: { message: data[0] },
          });
        }
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }, [user]);

  const flushOfflineQueue = useCallback(async () => {
    if (!user || offlineQueueRef.current.length === 0) return;
    const queue = [...offlineQueueRef.current];
    offlineQueueRef.current = [];
    setPendingCount(0);
    // Sequential: preserves send order (parallel flush reorders messages).
    const failed: typeof queue = [];
    for (const item of queue) {
      try {
        const ok = await trySendItem(item);
        if (!ok) failed.push(item);
      } catch {
        failed.push(item);
      }
    }
    if (failed.length > 0) {
      offlineQueueRef.current = failed;
      setPendingCount(failed.length);
      toast.error(`${failed.length} messages pending — still offline`);
    } else {
      toast.success('Messages sent!');
    }
  }, [user, trySendItem]);

  const sendMessage = useCallback(async (content: string, replyToId?: string | null) => {
    if (!user || !activeConversation || !content.trim()) return;

    const clientId = crypto.randomUUID();
    const optimisticMsg: Message = {
      id: clientId,
      conversation_id: activeConversation,
      sender_id: user.id,
      content: content.trim(),
      created_at: new Date().toISOString(),
      is_read: false,
      message_type: 'text',
      reply_to_id: replyToId || null,
    };

    setMessages(prev => [...prev, optimisticMsg]);

    if (!navigator.onLine) {
      offlineQueueRef.current.push({ kind: 'text', conversationId: activeConversation, clientMessageId: clientId, content: content.trim(), replyToId });
      setPendingCount(offlineQueueRef.current.length);
      return;
    }

    const { data, error } = await supabase.from('messages').insert({
      conversation_id: activeConversation,
      sender_id: user.id,
      content: content.trim(),
      message_type: 'text',
      reply_to_id: replyToId || null,
      client_msg_id: clientId,
    }).select();

    if (error) {
      // Idempotency conflict (23505): a retry already landed — reconcile from server.
      if ((error as { code?: string }).code === '23505') {
        const { data: existing } = await supabase
          .from('messages')
          .select('id, conversation_id, content, created_at, sender_id, message_type, is_deleted, is_read, delivered_at, read_at, image_url, file_url, file_name, file_size, file_type, reply_to_id, is_edited, reactions, forwarded_from, shared_activity_id, shared_quiz_id')
          .eq('client_msg_id', clientId)
          .maybeSingle();
        if (existing) {
          setMessages(prev => prev.map(m =>
            m.id === optimisticMsg.id ? { ...(existing as Message), reactions: undefined } as unknown as Message : m
          ));
          msgBroadcastRef.current?.send({
            type: 'broadcast',
            event: 'msg',
            payload: { message: existing },
          });
          return;
        }
      }
      offlineQueueRef.current.push({ kind: 'text', conversationId: activeConversation, clientMessageId: clientId, content: content.trim(), replyToId });
      setPendingCount(offlineQueueRef.current.length);
      toast.info('Message queued — will send when back online');
      return;
    }

    if (data?.[0]) {
      setMessages(prev => prev.map(m =>
        m.id === optimisticMsg.id ? { ...data[0], reactions: undefined } as unknown as Message : m
      ));
      msgBroadcastRef.current?.send({
        type: 'broadcast',
        event: 'msg',
        payload: { message: data[0] },
      });
    }
  }, [user, activeConversation]);

  const editMessage = useCallback(async (messageId: string, newContent: string) => {
    if (!user || !newContent.trim()) return;

    const prevMessages = messagesRef.current;
    setMessages(prev => prev.map(m => m.id === messageId ? { ...m, content: newContent.trim(), is_edited: true } : m));

    const { error } = await supabase
      .from('messages')
      .update({ content: newContent.trim(), is_edited: true })
      .eq('id', messageId)
      .eq('sender_id', user.id);

    if (error) {
      setMessages(prevMessages);
      toast.error('Edit failed');
    }
  }, [user]);

  const deleteMessage = useCallback(async (messageId: string) => {
    if (!user) return;

    const prevMessages = messagesRef.current;
    setMessages(prev => prev.map(m => m.id === messageId ? { ...m, is_deleted: true, content: '' } : m));

    const { error } = await supabase
      .from('messages')
      .update({ is_deleted: true })
      .eq('id', messageId)
      .eq('sender_id', user.id);

    if (error) {
      setMessages(prevMessages);
      toast.error('Delete failed');
    }
  }, [user]);

  const sendImage = useCallback(async (imageUrl: string) => {
    if (!user || !activeConversation || !imageUrl.trim()) return;

    const clientId = crypto.randomUUID();
    const optimisticMsg: Message = {
      id: clientId,
      conversation_id: activeConversation,
      sender_id: user.id,
      content: '',
      created_at: new Date().toISOString(),
      is_read: false,
      message_type: 'image',
      image_url: imageUrl,
    };

    setMessages(prev => [...prev, optimisticMsg]);

    if (!navigator.onLine) {
      offlineQueueRef.current.push({ kind: 'image', conversationId: activeConversation, clientMessageId: clientId, imageUrl });
      setPendingCount(offlineQueueRef.current.length);
      return;
    }

    const { data, error } = await supabase.from('messages').insert({
      conversation_id: activeConversation,
      sender_id: user.id,
      content: '',
      message_type: 'image',
      image_url: imageUrl,
      client_msg_id: clientId,
    }).select();

    if (error) {
      if ((error as { code?: string }).code === '23505') {
        const { data: existing } = await supabase
          .from('messages')
          .select('id, conversation_id, content, created_at, sender_id, message_type, is_deleted, is_read, delivered_at, read_at, image_url, file_url, file_name, file_size, file_type, reply_to_id, is_edited, reactions, forwarded_from, shared_activity_id, shared_quiz_id')
          .eq('client_msg_id', clientId)
          .maybeSingle();
        if (existing) {
          setMessages(prev => prev.map(m =>
            m.id === optimisticMsg.id ? { ...(existing as Message), reactions: undefined } as unknown as Message : m
          ));
          return;
        }
      }
      offlineQueueRef.current.push({ kind: 'image', conversationId: activeConversation, clientMessageId: clientId, imageUrl });
      setPendingCount(offlineQueueRef.current.length);
      toast.info('Image queued — will send when back online');
      return;
    }

    if (data?.[0]) {
      setMessages(prev => prev.map(m =>
        m.id === optimisticMsg.id ? { ...data[0], reactions: undefined } as unknown as Message : m
      ));
      msgBroadcastRef.current?.send({
        type: 'broadcast',
        event: 'msg',
        payload: { message: data[0] },
      });
    }
  }, [user, activeConversation]);

  const sendFile = useCallback(async (fileUrl: string, fileName: string, fileSize: number, fileType: string) => {
    if (!user || !activeConversation) return;

    const clientId = crypto.randomUUID();
    const optimisticMsg: Message = {
      id: clientId,
      conversation_id: activeConversation,
      sender_id: user.id,
      content: fileName,
      created_at: new Date().toISOString(),
      is_read: false,
      message_type: fileType.startsWith('video/') ? 'video' : fileType.startsWith('audio/') ? 'audio' : 'file',
      file_url: fileUrl,
      file_name: fileName,
      file_size: fileSize,
      file_type: fileType,
    };

    setMessages(prev => [...prev, optimisticMsg]);

    if (!navigator.onLine) {
      offlineQueueRef.current.push({ kind: 'file', conversationId: activeConversation, clientMessageId: clientId, fileUrl, fileName, fileSize, fileType });
      setPendingCount(offlineQueueRef.current.length);
      return;
    }

    const { data, error } = await supabase.from('messages').insert({
      conversation_id: activeConversation,
      sender_id: user.id,
      content: fileName,
      message_type: fileType.startsWith('video/') ? 'video' : fileType.startsWith('audio/') ? 'audio' : 'file',
      file_url: fileUrl,
      file_name: fileName,
      file_size: fileSize,
      file_type: fileType,
      client_msg_id: clientId,
    }).select();

    if (error) {
      if ((error as { code?: string }).code === '23505') {
        const { data: existing } = await supabase
          .from('messages')
          .select('id, conversation_id, content, created_at, sender_id, message_type, is_deleted, is_read, delivered_at, read_at, image_url, file_url, file_name, file_size, file_type, reply_to_id, is_edited, reactions, forwarded_from, shared_activity_id, shared_quiz_id')
          .eq('client_msg_id', clientId)
          .maybeSingle();
        if (existing) {
          setMessages(prev => prev.map(m =>
            m.id === optimisticMsg.id ? { ...(existing as Message), reactions: undefined } as unknown as Message : m
          ));
          return;
        }
      }
      offlineQueueRef.current.push({ kind: 'file', conversationId: activeConversation, clientMessageId: clientId, fileUrl, fileName, fileSize, fileType });
      setPendingCount(offlineQueueRef.current.length);
      toast.info('File queued — will send when back online');
      return;
    }

    if (data?.[0]) {
      setMessages(prev => prev.map(m =>
        m.id === optimisticMsg.id ? { ...data[0], reactions: undefined } as unknown as Message : m
      ));
      msgBroadcastRef.current?.send({
        type: 'broadcast',
        event: 'msg',
        payload: { message: data[0] },
      });
    }
  }, [user, activeConversation]);

  const sendReaction = useCallback(async (messageId: string, emoji: string) => {
    if (!user) return;

    const msg = messagesRef.current.find(m => m.id === messageId);
    if (!msg) return;

    const current = msg.reactions || {};
    const existingUsers = current[emoji] || [];
    const hasReacted = existingUsers.includes(user.id);

    const updated = { ...current };
    if (hasReacted) {
      updated[emoji] = existingUsers.filter(uid => uid !== user.id);
      if (updated[emoji].length === 0) delete updated[emoji];
    } else {
      updated[emoji] = [...existingUsers, user.id];
    }

    setMessages(prev => prev.map(m => m.id === messageId ? { ...m, reactions: updated } : m));

    // SECURITY DEFINER toggle: the only messages UPDATE policy is
    // "sender owns the row", so reacting to someone else's message used to
    // silently match 0 rows — the reaction looked fine, then vanished on
    // reload. The RPC toggles atomically and returns server-truth state.
    const { data: serverReactions, error } = await supabase
      .rpc('toggle_message_reaction', { p_message_id: messageId, p_emoji: emoji });
    if (error) {
      console.error('Reaction update error:', error);
      setMessages(prev => prev.map(m => m.id === messageId ? { ...m, reactions: current } : m));
      toast.error('Reaction failed');
      return;
    }
    if (serverReactions && typeof serverReactions === 'object') {
      setMessages(prev => prev.map(m =>
        m.id === messageId ? { ...m, reactions: serverReactions as Record<string, string[]> } : m
      ));
    }
  }, [user]);

  const forwardMessage = useCallback(async (messageId: string, targetConversationId: string) => {
    if (!user || !activeConversation) return;
    const msg = messagesRef.current.find(m => m.id === messageId);
    if (!msg) return;

    const senderProfile = messagesRef.current
      .filter(m => m.sender_id === msg.sender_id)
      .find(() => true);
    let senderName: string | null = null;
    try {
      const { data } = await supabase
        .from('profiles')
        .select('display_name')
        .eq('user_id', msg.sender_id)
        .single();
      senderName = (data as { display_name: string | null } | null)?.display_name ?? null;
    } catch { /* profile lookup failed */ }

    const forwardedFrom = {
      message_id: msg.id,
      sender_id: msg.sender_id,
      sender_name: senderName,
      conversation_id: activeConversation,
      forwarded_at: new Date().toISOString(),
    };

    const clientId = crypto.randomUUID();
    const sharedActivityId = msg.message_type === 'shared_activity' ? msg.shared_activity_id ?? null : null;
    const sharedQuizId = msg.message_type === 'shared_quiz' ? msg.shared_quiz_id ?? null : null;
    const isSharedCardAttachment = Boolean(sharedActivityId || sharedQuizId);
    const forwardedType: NonNullable<Message['message_type']> = sharedQuizId
      ? 'shared_quiz'
      : sharedActivityId
        ? 'shared_activity'
        : msg.message_type === 'image' ? 'image'
        : msg.message_type === 'video' ? 'video'
        : msg.message_type === 'audio' ? 'audio'
        : msg.message_type === 'file' ? 'file'
        : 'text';
    const optimisticMsg: Message = {
      id: clientId,
      conversation_id: targetConversationId,
      sender_id: user.id,
      content: msg.content || '',
      created_at: new Date().toISOString(),
      is_read: false,
      message_type: forwardedType,
      image_url: isSharedCardAttachment ? null : msg.image_url,
      file_url: isSharedCardAttachment ? null : msg.file_url,
      file_name: isSharedCardAttachment ? null : msg.file_name,
      file_size: isSharedCardAttachment ? null : msg.file_size,
      file_type: isSharedCardAttachment ? null : msg.file_type,
      shared_activity_id: sharedActivityId,
      shared_quiz_id: sharedQuizId,
      forwarded_from: forwardedFrom,
    };

    if (targetConversationId === activeConversation) {
      setMessages(prev => [...prev, optimisticMsg]);
    }

    const { data, error } = await supabase.from('messages').insert({
      conversation_id: targetConversationId,
      sender_id: user.id,
      content: msg.content || '',
      message_type: forwardedType,
      image_url: isSharedCardAttachment ? null : msg.image_url,
      file_url: isSharedCardAttachment ? null : msg.file_url,
      file_name: isSharedCardAttachment ? null : msg.file_name,
      file_size: isSharedCardAttachment ? null : msg.file_size,
      file_type: isSharedCardAttachment ? null : msg.file_type,
      shared_activity_id: sharedActivityId,
      shared_quiz_id: sharedQuizId,
      forwarded_from: forwardedFrom,
      client_msg_id: clientId,
    }).select();

    if (error) {
      // Queue a faithful copy: same kind, same target, forwarded_from intact
      // (the old fallback degraded everything to a plain text/image/file row
      // and dropped the forward attribution).
      offlineQueueRef.current.push({
        kind: 'forward',
        conversationId: targetConversationId,
        clientMessageId: clientId,
        content: msg.content || '',
        messageType: forwardedType,
        imageUrl: isSharedCardAttachment ? null : msg.image_url,
        fileUrl: isSharedCardAttachment ? null : msg.file_url,
        fileName: isSharedCardAttachment ? null : msg.file_name,
        fileSize: isSharedCardAttachment ? null : msg.file_size,
        fileType: isSharedCardAttachment ? null : msg.file_type,
        sharedActivityId,
        sharedQuizId,
        forwardedFrom,
      });
      setPendingCount(offlineQueueRef.current.length);
      toast.info('Message queued — will send when back online');
      return;
    }

    if (data?.[0]) {
      if (targetConversationId === activeConversation) {
        setMessages(prev => prev.map(m =>
          m.id === optimisticMsg.id ? { ...data[0], reactions: undefined } as unknown as Message : m
        ));
      }
      msgBroadcastRef.current?.send({
        type: 'broadcast',
        event: 'msg',
        payload: { message: data[0] },
      });
      // Success/failure toasts live here so the caller can never show
      // "forwarded" for a message that was only queued or failed.
      toast.success('Message forwarded');
    }

      (async () => {
        try {
          await fetchConversations();
        } catch {
          // network error — keep UI running
        }
      })();
  }, [user, activeConversation]);

  const startConversation = useCallback(async (otherUserId: string): Promise<string | null> => {
    if (!user) throw new Error('Not authenticated');

    const { data, error } = await supabase
      .rpc('find_or_create_dm', { other_user_id: otherUserId });

    if (error) throw new Error(error.message);
    const result = data as { conversation_id?: string; error?: string };
    if (result?.error) throw new Error(result.error);
    if (!result?.conversation_id) throw new Error('Failed to create conversation');

    const convId = result.conversation_id;
    await fetchConversations();
    await openConversation(convId);
    return convId;
  }, [user, openConversation, fetchConversations]);

  const deleteConversation = useCallback(async (conversationId: string): Promise<(() => Promise<void>) | undefined> => {
    if (!user) return;

    const conv = conversationsRef.current.find(c => c.id === conversationId);

    setConversations(prev => prev.filter(c => c.id !== conversationId));
    if (activeConvRef.current === conversationId) {
      setActiveConversation(null);
      setMessages([]);
    }

    const { error } = await supabase
      .from('conversation_participants')
      .delete()
      .eq('conversation_id', conversationId)
      .eq('user_id', user.id);

    if (error) {
      if (conv) setConversations(prev => [...prev, conv]);
      toast.error('Failed to delete conversation');
      return;
    }

    return async () => {
      const { error: rejoinErr } = await supabase
        .from('conversation_participants')
        .insert({
          conversation_id: conversationId,
          user_id: user.id,
          last_read_at: new Date().toISOString(),
        });
      if (rejoinErr) {
        toast.error('Undo failed');
        return;
      }
      (async () => {
        try {
          await fetchConversations();
        } catch {
          // network error — keep UI running
        }
      })();
    };
  }, [user, fetchConversations]);

  const searchUsers = useCallback(async (query: string): Promise<Profile[]> => {
    if (!user || !query.trim()) return [];

    try {
      const { data } = await supabase
        .from('profiles')
        .select('user_id, display_name, avatar_url, bio')
        .neq('user_id', user.id)
        .or(`display_name.ilike.%${query}%,bio.ilike.%${query}%`)
        .limit(20);

      return data || [];
    } catch (err) {
      console.error('User search failed:', err);
      return [];
    }
  }, [user]);

  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
  const SAFE_EXT = /^[a-z0-9]{1,5}$/i;

  const uploadFile = useCallback(async (file: File): Promise<{ url: string | null; error: string | null }> => {
    if (!user) return { url: null, error: 'Not authenticated' };
    if (file.size > MAX_UPLOAD_BYTES) return { url: null, error: 'File too large (10MB max)' };

    const rawExt = file.name.split('.').pop() || 'bin';
    const ext = SAFE_EXT.test(rawExt) ? rawExt.toLowerCase() : 'bin';
    const fileName = `${user.id}/${crypto.randomUUID()}.${ext}`;

    const { data, error } = await supabase.storage
      .from('chat-files')
      .upload(fileName, file, {
        contentType: file.type,
      });

    if (error) return { url: null, error: error.message };

    const publicUrl = supabase.storage
      .from('chat-files')
      .getPublicUrl(data.path).data?.publicUrl ?? null;

    return { url: publicUrl, error: null };
  }, [user]);

  const uploadImage = useCallback(async (file: File): Promise<string | null> => {
    if (!user) return null;
    if (file.size > MAX_UPLOAD_BYTES) { toast.error('Image too large (10MB max)'); return null; }

    const rawExt = file.name.split('.').pop() || 'jpg';
    const ext = SAFE_EXT.test(rawExt) ? rawExt.toLowerCase() : 'jpg';
    const fileName = `${user.id}/${crypto.randomUUID()}.${ext}`;

    const { data, error } = await supabase.storage
      .from('chat-images')
      .upload(fileName, file, {
        contentType: file.type,
      });

    if (error) { console.error('Upload error:', error); toast.error(friendlyErrorMessage(error, 'Image upload failed. Please try again.')); return null; }

    const publicUrl = supabase.storage
      .from('chat-images')
      .getPublicUrl(data.path).data?.publicUrl ?? null;

    return publicUrl;
  }, [user]);

  useEffect(() => {
    fetchConversations();
    const onOnline = () => {
      fetchConversations();
      if (offlineQueueRef.current.length > 0) {
        flushOfflineQueue();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [fetchConversations, flushOfflineQueue]);

  const pushMessage = useCallback((message: Message) => {
    setMessages(prev => {
      if (prev.some(m => m.id === message.id)) return prev;
      return [...prev, message].sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
    });
    // Per-conversation and global realtime deliveries both funnel here.
    // The shared seen-set dedupes against the global channel / broadcast /
    // realtime paths so a message is mark-read-queued exactly once, and only
    // when the user is actually inside this conversation.
    if (markIncomingSeen(message.id)) {
      markActiveReadRef.current?.(message.conversation_id, message.sender_id);
    }
    // Keep the sidebar preview in sync: per-conversation realtime only appends
    // to the message list, so bump last_message + ordering here as well.
    setConversations(prev => {
      if (!prev.some(c => c.id === message.conversation_id)) return prev;
      const updated = prev.map(c =>
        c.id === message.conversation_id ? { ...c, last_message: message } : c
      );
      return updated.sort((a, b) => {
        const aTime = a.last_message?.created_at;
        const bTime = b.last_message?.created_at;
        if (!aTime && !bTime) return 0;
        if (!aTime) return 1;
        if (!bTime) return -1;
        return bTime.localeCompare(aTime);
      });
    });
  }, [markIncomingSeen]);

  const broadcastMessage = useCallback((message: Message) => {
    msgBroadcastRef.current?.send({
      type: 'broadcast',
      event: 'msg',
      payload: { message },
    });
  }, []);

  const queueVoiceNote = useCallback((
    conversationId: string,
    blob: Blob,
    senderId: string,
    duration: number,
    clientMessageId: string,
  ) => {
    offlineQueueRef.current.push({
      kind: 'voice',
      conversationId,
      clientMessageId,
      blob,
      senderId,
      duration,
    });
    setPendingCount(offlineQueueRef.current.length);
  }, []);

  return {
    conversations,
    activeConversation,
    messages,
    loading,
    messagesLoading,
    hasMoreMessages,
    loadingMore,
    loadMoreMessages,
    openConversation,
    sendMessage,
    forwardMessage,
    editMessage,
    deleteMessage,
    hideMessage,
    sendImage,
    sendFile,
    sendReaction,
    startConversation,
    deleteConversation,
    searchUsers,
    uploadImage,
    uploadFile,
    setActiveConversation,
    fetchConversations,
    totalUnreadCount,
    markingRead,
    staleUnread,
    pushMessage,
    globalChannelStatus,
    globalInsertCount,
    pendingCount,
    flushOfflineQueue,
    broadcastMessage,
    queueVoiceNote,
  };
}

