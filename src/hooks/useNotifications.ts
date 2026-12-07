import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useUserStorage } from './useUserStorage';

export type NotificationKind =
  | 'achievement'
  | 'streak'
  | 'syllabus'
  | 'rank'
  | 'reminder'
  | 'info'
  | 'chat_message'
  | 'friend_request';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
  /** Idempotency key — prevents the same event from being posted twice. */
  dedupe?: string;
}

const MAX_NOTIFICATIONS = 50;
const STREAK_REMINDER_HOUR = 18; // 6pm local

/**
 * Per-user notification center with optional Browser Notification API
 * integration. Survives reloads via useUserStorage.
 *
 * The generic 9am "daily mission" reminder was removed: it repeated what the
 * home screen already says. The only automatic study nudge is one evening
 * message, and only when a streak is actually at risk.
 *
 * Caller-driven events via `push(...)` still cover achievements, syllabus,
 * rank, and other real milestones.
 */
export function useNotifications(opts: { hasStudiedToday: boolean; currentStreak: number }) {
  const { hasStudiedToday, currentStreak } = opts;
  const [items, setItems] = useUserStorage<AppNotification[]>('notifications', []);
  const [permission, setPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'denied',
  );

  const seenDedupes = useRef<Set<string>>(new Set());
  useEffect(() => {
    seenDedupes.current = new Set(items.map(i => i.dedupe).filter(Boolean) as string[]);
  }, [items]);

  const fireBrowser = useCallback((title: string, body: string) => {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission !== 'granted') return;
    try {
      new Notification(title, { body, icon: '/pwa-192x192.png', badge: '/pwa-192x192.png' });
    } catch {
      /* some browsers (iOS PWA) require ServiceWorkerRegistration.showNotification */
    }
  }, []);

  const push = useCallback(
    (n: Omit<AppNotification, 'id' | 'createdAt' | 'read'>) => {
      if (n.dedupe && seenDedupes.current.has(n.dedupe)) return;
      const created: AppNotification = {
        ...n,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
        read: false,
      };
      setItems(prev => [created, ...prev].slice(0, MAX_NOTIFICATIONS));
      fireBrowser(n.title, n.body);
    },
    [setItems, fireBrowser],
  );

  const markAllRead = useCallback(() => {
    setItems(prev => prev.map(i => (i.read ? i : { ...i, read: true })));
  }, [setItems]);

  const markReadExcept = useCallback((kinds: Set<string>) => {
    setItems(prev => prev.map(i =>
      (!i.read && !kinds.has(i.kind)) ? { ...i, read: true } : i
    ));
  }, [setItems]);

  const markReadByKind = useCallback((kind: NotificationKind) => {
    setItems(prev => prev.map(i =>
      (!i.read && i.kind === kind) ? { ...i, read: true } : i
    ));
  }, [setItems]);

  const clear = useCallback(() => setItems([]), [setItems]);

  const requestPermission = useCallback(async () => {
    if (typeof Notification === 'undefined') return 'denied' as NotificationPermission;
    if (Notification.permission !== 'default') {
      setPermission(Notification.permission);
      return Notification.permission;
    }
    const result = await Notification.requestPermission();
    setPermission(result);
    return result;
  }, []);

  // One gentle evening nudge, and only when a streak is actually at risk.
  useEffect(() => {
    const check = () => {
      const now = new Date();
      if (hasStudiedToday || currentStreak <= 0) return;
      if (now.getHours() < STREAK_REMINDER_HOUR) return;

      // Local calendar day, so the dedupe resets at the student's midnight,
      // not at UTC midnight.
      const dayKey = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0'),
      ].join('-');

      push({
        kind: 'streak',
        title: 'Your streak is still safe',
        body: `A few questions today will keep your ${currentStreak}-day streak going.`,
        dedupe: `streak:${dayKey}`,
      });
    };

    check();
    const id = setInterval(check, 5 * 60 * 1000); // every 5 min
    return () => clearInterval(id);
  }, [hasStudiedToday, currentStreak, push]);

  const unreadCount = useMemo(() => items.filter(i => !i.read).length, [items]);

  return {
    notifications: items,
    unreadCount,
    push,
    markAllRead,
    markReadExcept,
    markReadByKind,
    clear,
    permission,
    requestPermission,
  };
}
