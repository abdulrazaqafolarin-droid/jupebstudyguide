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
const DAILY_MISSION_REMINDER_HOUR = 9; // 9am local
const STREAK_REMINDER_HOUR = 18; // 6pm local

/**
 * Per-user notification center with optional Browser Notification API
 * integration. Survives reloads via useUserStorage.
 *
 * Auto-emits one study reminder per day:
 *  - after 9am, a friendly note that the daily mission is ready
 *  - after 6pm, a streak-specific nudge replaces the morning copy, but only
 *    when a streak is actually at risk
 *  - both share one dedupe key, so they never both land on the same day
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

  // One study reminder per day: the mission note in the morning, replaced by
  // the streak nudge in the evening only when a streak is actually at risk.
  useEffect(() => {
    const check = () => {
      const now = new Date();
      const hour = now.getHours();
      if (hasStudiedToday || hour < DAILY_MISSION_REMINDER_HOUR) return;

      // Local calendar day, so the dedupe resets at the student's midnight,
      // not at UTC midnight.
      const dayKey = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0'),
      ].join('-');
      const dedupe = `study:${dayKey}`;

      if (hour >= STREAK_REMINDER_HOUR && currentStreak > 0) {
        push({
          kind: 'streak',
          title: 'Your streak is still safe',
          body: `A few questions today will keep your ${currentStreak}-day streak going.`,
          dedupe,
        });
        return;
      }

      push({
        kind: 'reminder',
        title: 'Your daily mission is ready',
        body: 'A short lesson and a few questions — take it at your pace.',
        dedupe,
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
