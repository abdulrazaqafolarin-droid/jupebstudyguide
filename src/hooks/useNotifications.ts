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
const DAILY_REMINDER_HOUR = 9;   // 9am local

/**
 * Per-user notification center with optional Browser Notification API
 * integration. Survives reloads via useUserStorage.
 *
 * Auto-emits one gentle reminder per day:
 *  - after 9am, "Ready when you are" if the student hasn't studied
 *  - after 6pm, a streak-specific nudge replaces the generic one
 *  - Caller-driven events via `push(...)` for achievements, syllabus, rank, etc.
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

  // One gentle reminder per day (in-app, no service worker required).
  useEffect(() => {
    const check = () => {
      const now = new Date();
      const dayKey = now.toISOString().slice(0, 10);
      if (hasStudiedToday) return;

      const evening = now.getHours() >= STREAK_REMINDER_HOUR;
      const morning = now.getHours() >= DAILY_REMINDER_HOUR;
      // A single dedupe key means the 9am reminder and the 6pm streak nudge
      // never both land in the same day.
      const dedupe = `daily:${dayKey}`;

      if (evening && currentStreak > 0) {
        push({
          kind: 'streak',
          title: 'Your streak is still safe',
          body: `A few questions today will keep your ${currentStreak}-day streak going.`,
          dedupe,
        });
      } else if (morning) {
        push({
          kind: 'reminder',
          title: 'Ready when you are',
          body: 'Ten focused minutes today is enough to keep your momentum.',
          dedupe,
        });
      }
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
