import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

interface PresenceState {
  user_id: string;
  online_at: string;
  typing_in: string | null;
  recording_vn_in: string | null;
}

interface PresenceContextValue {
  isOnline: (userId: string) => boolean;
  isTyping: (userId: string) => boolean;
  isRecordingVn: (userId: string) => boolean;
  setTyping: (isTyping: boolean) => void;
  setRecordingVn: (isRecording: boolean) => void;
  setActiveConversation: (convId: string | null) => void;
  getLastSeen: (userId: string) => string | null;
}

const PresenceContext = createContext<PresenceContextValue>({
  isOnline: () => false,
  isTyping: () => false,
  isRecordingVn: () => false,
  setTyping: () => {},
  setRecordingVn: () => {},
  setActiveConversation: () => {},
  getLastSeen: () => null,
});

const onlineStatusCache = new Map<string, { allowed: boolean; at: number }>();
const ONLINE_STATUS_TTL_MS = 5 * 60 * 1000;
const ONLINE_STATUS_MAX = 500;

function ignoreRejection(result: PromiseLike<unknown> | void): void {
  void Promise.resolve(result).catch(() => {});
}

async function canViewOnlineStatus(viewerId: string, targetId: string): Promise<boolean> {
  const cacheKey = `${viewerId}_${targetId}`;
  const cached = onlineStatusCache.get(cacheKey);
  if (cached && Date.now() - cached.at < ONLINE_STATUS_TTL_MS) return cached.allowed;
  try {
    const { data } = await supabase.rpc('can_view_online_status', { p_target_user_id: targetId });
    const allowed = data !== false;
    if (onlineStatusCache.size >= ONLINE_STATUS_MAX) {
      const oldest = onlineStatusCache.keys().next().value;
      if (oldest) onlineStatusCache.delete(oldest);
    }
    onlineStatusCache.set(cacheKey, { allowed, at: Date.now() });
    return allowed;
  } catch {
    return true;
  }
}

async function canViewOnlineStatusMany(viewerId: string, targetIds: string[]): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  const now = Date.now();
  const uncached = targetIds.filter((id) => {
    const cached = onlineStatusCache.get(`${viewerId}_${id}`);
    if (cached && now - cached.at < ONLINE_STATUS_TTL_MS) {
      result.set(id, cached.allowed);
      return false;
    }
    return true;
  });
  if (uncached.length > 0) {
    try {
      // Chunk so large groups never silently drop members past the first 50.
      for (let i = 0; i < uncached.length; i += 50) {
        const chunk = uncached.slice(i, i + 50);
        const { data } = await supabase.rpc('can_view_online_status_many', {
          p_user_ids: chunk,
        });
        for (const row of ((data ?? []) as { user_id: string; allowed: boolean }[])) {
          result.set(row.user_id, row.allowed);
          if (onlineStatusCache.size >= ONLINE_STATUS_MAX) {
            const oldest = onlineStatusCache.keys().next().value;
            if (oldest) onlineStatusCache.delete(oldest);
          }
          onlineStatusCache.set(`${viewerId}_${row.user_id}`, { allowed: row.allowed, at: now });
        }
      }
      // Anyone the RPC didn't return defaults to visible.
      for (const id of uncached) {
        if (!result.has(id)) result.set(id, true);
      }
    } catch {
      for (const id of uncached) result.set(id, true);
    }
  }
  return result;
}

export function PresenceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());
  const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
  const [recordingUsers, setRecordingUsers] = useState<Set<string>>(new Set());
  const [lastSeenCache, setLastSeenCache] = useState<Record<string, string>>({});
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeConvRef = useRef<string | null>(null);
  const lastSeenInflight = useRef<Set<string>>(new Set());
  const visibilityHandlersRef = useRef<(() => void) | null>(null);
  const privacyFilterRef = useRef<Set<string>>(new Set());
  // Full presence payload we last tracked (track() REPLACES the whole state,
  // so partial updates must be merged, not sent raw).
  const myStateRef = useRef<PresenceState | null>(null);
  // Partial updates made before the channel subscribed, replayed on subscribe.
  const pendingTrackRef = useRef<Partial<PresenceState> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposedRef = useRef(false);

  const trackState = useCallback((partial: Partial<PresenceState>) => {
    if (!user) return;
    const merged: PresenceState = {
      user_id: user.id,
      online_at: myStateRef.current?.online_at ?? new Date().toISOString(),
      typing_in: myStateRef.current?.typing_in ?? null,
      recording_vn_in: myStateRef.current?.recording_vn_in ?? null,
      ...partial,
    };
    myStateRef.current = merged;
    const ch = channelRef.current;
    if (ch) {
      ignoreRejection(ch.track(merged));
    } else {
      pendingTrackRef.current = { ...(pendingTrackRef.current ?? {}), ...partial };
    }
  }, [user]);

  // Mirror presence into the user_presence table. Live schema is
  // (user_id, status, last_seen, updated_at) — the earlier is_online /
  // typing_in / online_at columns don't exist on the live table, so every
  // write used to fail with an unknown-column error.
  // Throttled: setTyping fires on every keystroke, and this write now
  // actually succeeds, so without a cap each keystroke would be a DB write
  // (and, since user_presence is in the realtime publication, a broadcast to
  // every connected client). State transitions (offline/online/subscribe)
  // pass immediate: true.
  const lastPresenceWriteRef = useRef(0);
  const syncPresenceToDb = useCallback(async (data: {
    is_online?: boolean;
    last_seen_at?: string;
    immediate?: boolean;
  }) => {
    if (!user) return;
    if (!data.immediate) {
      const now = Date.now();
      if (now - lastPresenceWriteRef.current < 5000) return;
    }
    lastPresenceWriteRef.current = Date.now();
    const row: { user_id: string; status?: string; last_seen?: string } = { user_id: user.id };
    row.status = data.is_online === false ? 'offline' : 'online';
    row.last_seen = data.last_seen_at ?? new Date().toISOString();
    try {
      const { error } = await supabase.from('user_presence').upsert(row);
      if (error) console.warn('[presence] user_presence upsert failed:', error.message);
    } catch (error) {
      console.warn('[presence] user_presence upsert failed:', error);
    }
  }, [user]);

  // Update last_seen_at in DB when user goes offline
  const updateLastSeen = useCallback(async () => {
    if (!user) return;
    try {
      await supabase.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('user_id', user.id);
    } catch { /* silent */ }
  }, [user]);

  const reconnectPresence = useCallback(() => {
    if (!user || channelRef.current) return;

    const channel = supabase.channel('chat-presence', {
      config: { presence: { key: user.id } },
    });
    let handledFailure = false;
    const cleanupVisibilityHandlers = () => {
      visibilityHandlersRef.current?.();
      visibilityHandlersRef.current = null;
    };
    const handleVisibilityChange = () => {
      if (disposedRef.current) return;
      if (document.visibilityState === 'hidden') {
        ignoreRejection(channel.untrack());
        void updateLastSeen();
        void syncPresenceToDb({ is_online: false, last_seen_at: new Date().toISOString(), immediate: true });
      } else {
        trackState({ online_at: new Date().toISOString(), typing_in: null, recording_vn_in: null });
        void syncPresenceToDb({ is_online: true, immediate: true });
      }
    };
    const handleBeforeUnload = () => {
      if (disposedRef.current) return;
      ignoreRejection(channel.untrack());
      void updateLastSeen();
      void syncPresenceToDb({ is_online: false, last_seen_at: new Date().toISOString(), immediate: true });
    };
    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<PresenceState>();
        const userIds = Object.keys(state);

        const online = new Set<string>();
        const typing = new Set<string>();
        const recording = new Set<string>();
        const toCheck: string[] = [];
        Object.values(state).forEach((presences) => {
          presences.forEach((p) => {
            if (p.user_id === user.id) return;
            toCheck.push(p.user_id);
          });
        });
        if (toCheck.length > 0) {
          canViewOnlineStatusMany(user.id, toCheck).then((allowedMap) => {
            const filteredOnline = new Set<string>();
            const filteredTyping = new Set<string>();
            const filteredRecording = new Set<string>();
            for (const peerId of toCheck) {
              if (!allowedMap.get(peerId)) continue;
              filteredOnline.add(peerId);
              const presences = state[peerId] || [];
              presences.forEach((p) => {
                if (p.typing_in && p.typing_in === activeConvRef.current) {
                  filteredTyping.add(p.user_id);
                }
                if (p.recording_vn_in && p.recording_vn_in === activeConvRef.current) {
                  filteredRecording.add(p.user_id);
                }
              });
            }
            setOnlineUsers(filteredOnline);
            setTypingUsers(filteredTyping);
            setRecordingUsers(filteredRecording);
          }).catch(() => {});
        } else {
          setOnlineUsers(online);
          setTypingUsers(typing);
          setRecordingUsers(recording);
        }
      })
      .subscribe((status) => {
        if (disposedRef.current || handledFailure) return;

        if (status === 'SUBSCRIBED') {
          if (channelRef.current && channelRef.current !== channel) return;
          channelRef.current = channel;
          const now = new Date().toISOString();
          const queued = pendingTrackRef.current;
          pendingTrackRef.current = null;
          // Re-apply anything queued while disconnected (typing/recording),
          // otherwise start a clean online state.
          trackState({ online_at: now, typing_in: null, recording_vn_in: null, ...(queued ?? {}) });
          void syncPresenceToDb({ is_online: true, immediate: true });

          cleanupVisibilityHandlers();
          document.addEventListener('visibilitychange', handleVisibilityChange);
          window.addEventListener('beforeunload', handleBeforeUnload);
          visibilityHandlersRef.current = () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('beforeunload', handleBeforeUnload);
          };
          return;
        }

        if (status === 'CHANNEL_ERROR' || status === 'CLOSED' || status === 'TIMED_OUT') {
          // Ignore events from a channel another connection has superseded.
          if (channelRef.current && channelRef.current !== channel) return;
          // removeChannel() can synchronously emit CLOSED while it tears the
          // channel down. Mark this attempt handled first so that re-entrant
          // callback cannot call removeChannel() again and recurse forever.
          handledFailure = true;
          console.warn('[presence] channel', status, '— reconnecting in 3s');
          channelRef.current = null;
          cleanupVisibilityHandlers();
          ignoreRejection(supabase.removeChannel(channel));
          if (reconnectTimerRef.current) return;
          reconnectTimerRef.current = setTimeout(() => {
            reconnectTimerRef.current = null;
            reconnectPresence();
          }, 3000);
        }
      });
  }, [user, updateLastSeen, syncPresenceToDb, trackState]);

  useEffect(() => {
    if (!user) return;
    disposedRef.current = false;
    reconnectPresence();
    return () => {
      disposedRef.current = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (channelRef.current) {
        ignoreRejection(supabase.removeChannel(channelRef.current));
        channelRef.current = null;
      }
      visibilityHandlersRef.current?.();
      visibilityHandlersRef.current = null;
      myStateRef.current = null;
      pendingTrackRef.current = null;
    };
  }, [user, reconnectPresence]);

  // Durable last-seen layer over Supabase Realtime: user_presence is in the
  // supabase_realtime publication, so when a peer's app is backgrounded or
  // closed their row flips to offline with a fresh last_seen and every open
  // client's header updates immediately — no waiting for the presence-channel
  // leave timeout or a periodic RPC check.
  // Privacy-safe by construction: entries are only refreshed when the
  // privacy-checked get_last_seen RPC already granted one (cache exists and
  // non-empty). Denied ('') and unknown users never get an entry created
  // here, so raw table events can't bypass profiles.privacy_last_seen.
  useEffect(() => {
    if (!user) return;
    const tableChannel = supabase.channel(`jupeb-presence-table-${user.id}`);
    const applyRow = (row: { user_id?: string; last_seen?: string | null }) => {
      const peerId = row?.user_id;
      const seenAt = row?.last_seen;
      if (!peerId || peerId === user.id || !seenAt) return;
      setLastSeenCache(prev => {
        const existing = prev[peerId];
        if (!existing) return prev; // unknown or privacy-denied ('') — leave alone
        const nextMs = Date.parse(seenAt);
        const curMs = Date.parse(existing);
        // Newer-wins (numeric compare: DB emits +00:00 offsets, JS emits Z).
        if (Number.isNaN(nextMs) || Number.isNaN(curMs) || nextMs <= curMs) return prev;
        return { ...prev, [peerId]: seenAt };
      });
    };
    tableChannel
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_presence' },
        payload => applyRow(payload.new as { user_id?: string; last_seen?: string | null }))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'user_presence' },
        payload => applyRow(payload.new as { user_id?: string; last_seen?: string | null }))
      .subscribe();
    return () => {
      ignoreRejection(supabase.removeChannel(tableChannel));
    };
  }, [user]);

  const setTyping = useCallback((isTyping: boolean) => {
    if (!user) return;

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    // trackState queues updates until the channel subscribes, so the first
    // keystrokes in a conversation are no longer silently dropped.
    trackState({ typing_in: isTyping ? activeConvRef.current : null });
    void syncPresenceToDb({ is_online: true });

    if (isTyping) {
      typingTimeoutRef.current = setTimeout(() => {
        trackState({ typing_in: null });
      }, 3000);
    }
  }, [user, trackState, syncPresenceToDb]);

  const setRecordingVn = useCallback((isRecording: boolean) => {
    if (!user) return;
    trackState({ recording_vn_in: isRecording ? activeConvRef.current : null });
    void syncPresenceToDb({ is_online: true });
  }, [user, trackState, syncPresenceToDb]);

  const setActiveConversation = useCallback((convId: string | null) => {
    activeConvRef.current = convId;
  }, []);

  const isOnline = useCallback((userId: string) => onlineUsers.has(userId), [onlineUsers]);
  const isTyping = useCallback((userId: string) => typingUsers.has(userId), [typingUsers]);
  const isRecordingVn = useCallback((userId: string) => recordingUsers.has(userId), [recordingUsers]);

  const getLastSeen = useCallback((userId: string) => {
    if (onlineUsers.has(userId)) return null;
    // '' = resolved-but-unavailable (privacy denied / never seen). Remember it
    // so rerendering header components don't refetch forever.
    if (userId in lastSeenCache) return lastSeenCache[userId] || null;
    // Dedupe in-flight lookups so group headers don't fan out N identical RPCs.
    if (!lastSeenInflight.current.has(userId)) {
      lastSeenInflight.current.add(userId);
      void supabase.rpc('get_last_seen', { p_target_user_id: userId })
        .then(({ data, error }) => {
          if (!error) {
            setLastSeenCache(prev => ({ ...prev, [userId]: data || '' }));
          }
        })
        .catch(() => { /* unavailable; retry on next render */ })
        .finally(() => {
          lastSeenInflight.current.delete(userId);
        });
    }
    return null;
  }, [onlineUsers, lastSeenCache]);

  // Memoized so consumers' effects (e.g. Chat's active-conversation sync)
  // don't re-fire on every provider render.
  const value = useMemo(() => ({
    isOnline, isTyping, isRecordingVn, setTyping, setRecordingVn, setActiveConversation, getLastSeen,
  }), [isOnline, isTyping, isRecordingVn, setTyping, setRecordingVn, setActiveConversation, getLastSeen]);

  return (
    <PresenceContext.Provider value={value}>
      {children}
    </PresenceContext.Provider>
  );
}

export function usePresenceContext() {
  return useContext(PresenceContext);
}
