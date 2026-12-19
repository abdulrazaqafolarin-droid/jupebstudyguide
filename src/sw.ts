/// <reference types="vite/client" />
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope;

interface ActionNotificationOptions extends NotificationOptions {
  vibrate?: number[];
  actions?: Array<{ action: string; title: string; icon?: string }>;
}

// Public client configuration is safe to bundle in a service worker. The
// action endpoint uses an unguessable, expiring token for authorization; the
// publishable key is not a service-role credential.
const SUPABASE_URL = "https://gzyczowqqywesqhqqpdi.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_GVQs-O9yijr0XIbB6cVvEw_pvQyFXbX";
const PAGE_CACHE = 'rutex-pages-v1';

// Hashed assets and the web manifest are precached. index.html is deliberately
// not precached: navigations are handled network-first below so a new deploy
// is visible on the next load instead of being trapped behind an old shell.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

registerRoute(
  ({ request, url }) => request.mode === 'navigate' && url.origin === self.location.origin,
  new NetworkFirst({
    cacheName: PAGE_CACHE,
    plugins: [
      new ExpirationPlugin({ maxEntries: 12, maxAgeSeconds: 7 * 24 * 60 * 60 }),
      {
        async handlerDidError({ request }) {
          const cache = await self.caches.open(PAGE_CACHE);
          const direct = await cache.match(request);
          if (direct) return direct;
          const keys = await cache.keys();
          const shellKey =
            keys.find((key) => new URL(key.url).pathname === '/') ??
            keys.find((key) => new URL(key.url).pathname === '/index.html') ??
            keys[keys.length - 1];
          if (shellKey) {
            const shell = await cache.match(shellKey);
            if (shell) return shell;
          }
          return Response.error();
        },
      },
    ],
  }),
);

// Hashed lazy route chunks and assets are immutable. Cache them the first time
// they are requested so visited routes keep working offline without making
// every install/download wait for the whole app bundle.
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    url.pathname.startsWith('/assets/'),
  new CacheFirst({
    cacheName: 'rutex-assets-v1',
    plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60 })],
  }),
);

// A fully precached worker activates immediately instead of waiting for the
// student to tap the update banner. Open tabs still running the old bundle
// receive controllerchange and surface the reload prompt; online navigations
// always pick up the latest HTML shell.
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

// Kept for compatibility with older pages that explicitly request activation.
clientsClaim();

self.addEventListener('message', (event) => {
  // Only same-origin pages may control the worker lifecycle.
  if (event.origin !== self.location.origin) return;
  if (event.data && event.data.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  }
});

function sanitizePushObject(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string') result[key.slice(0, 64)] = entry.slice(0, 500);
    else if (typeof entry === 'number' || typeof entry === 'boolean') result[key.slice(0, 64)] = String(entry);
  }
  return result;
}

self.addEventListener('push', (event) => {
  let parsed: Record<string, unknown> = {};
  try {
    const raw = event.data ? (event.data.json() as unknown) : null;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) parsed = raw as Record<string, unknown>;
  } catch {
    /* non-JSON push payload */
  }

  const title = typeof parsed.title === 'string' && parsed.title.trim()
    ? parsed.title.slice(0, 120)
    : 'JUPEB Master';
  const body = typeof parsed.body === 'string' ? parsed.body.slice(0, 500) : '';
  const notificationData = sanitizePushObject(parsed.data);
  const isChat = notificationData.type === 'chat';
  const options: ActionNotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    vibrate: [200, 100, 200],
    data: notificationData,
    tag: isChat && typeof notificationData.conversation_id === 'string'
      ? `chat:${notificationData.conversation_id}`
      : undefined,
    actions: isChat
      ? [
          { action: 'reply', title: 'Reply' },
          { action: 'read', title: 'Mark as read' },
        ]
      : [],
    requireInteraction: true,
  };

  // If a tab is already focused, the in-app banner (InAppNotificationBar)
  // shows this arrival — skip the duplicate system notification. Mirrors the
  // Android rule: foreground → in-app banner only.
  event.waitUntil(
    (async () => {
      const wins = (await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })) as WindowClient[];
      if (wins.some((c) => c.focused)) return;
      await self.registration.showNotification(title, options);
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  const raw = event.notification.data as { url?: string; read_token?: string } | null;

  // Browser notifications have action buttons but no editable inline text
  // field. "Reply" opens the exact conversation; Android provides RemoteInput.
  if (event.action === 'read' && raw?.read_token) {
    event.waitUntil((async () => {
      try {
        const response = await fetch(`${SUPABASE_URL}/functions/v1/notification-action`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: SUPABASE_PUBLISHABLE_KEY,
          },
          body: JSON.stringify({ token: raw.read_token, action: 'read' }),
        });
        // Keep the notification visible on network/server errors so the user
        // can retry. 410 means the one-time action was already used or expired.
        if (response.ok || response.status === 410) event.notification.close();
      } catch {
        // Leave the notification available for retry when connectivity returns.
      }
    })());
    return;
  }

  event.notification.close();
  let targetUrl: URL;
  try {
    targetUrl = new URL(raw?.url || '/', self.location.origin);
  } catch {
    return;
  }
  if (targetUrl.origin !== self.location.origin) return;
  const url = `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (!('focus' in client)) continue;
      if ('navigate' in client) await client.navigate(url);
      await client.focus();
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
