import type {
  WebSocketLike,
  WebSocketLikeConstructor,
} from "@supabase/supabase-js";

const DISABLED_SOCKET_URL = "https://realtime-disabled.invalid";

let warnedAboutUnavailableSocket = false;

/**
 * Minimal WebSocket-like object used only when the browser refuses to create a
 * real WebSocket. Realtime features become unavailable, but the app can keep
 * working over REST instead of crashing the whole page during channel setup.
 */
function createDisabledSocket(url: string | URL): WebSocketLike {
  return {
    CONNECTING: 0,
    OPEN: 1,
    CLOSING: 2,
    CLOSED: 3,
    readyState: 3,
    url: String(url) || DISABLED_SOCKET_URL,
    protocol: "",
    binaryType: "arraybuffer",
    bufferedAmount: 0,
    extensions: "",
    close() {},
    send() {},
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    addEventListener() {},
    removeEventListener() {},
  };
}

/**
 * Safari and some iOS in-app browsers throw synchronously from the WebSocket
 * constructor when a connection is blocked by CSP or the embedding browser.
 * Supabase treats that as a fatal error during `channel.subscribe()`, so give
 * it a safe transport that degrades to REST instead of taking down the page.
 *
 * When a native WebSocket is available and allowed, this is a transparent
 * pass-through; normal realtime continues to work.
 */
export function createSafeRealtimeTransport():
  | WebSocketLikeConstructor
  | undefined {
  if (typeof WebSocket === "undefined") return undefined;

  return function SafeRealtimeWebSocket(
    this: unknown,
    url: string | URL,
    protocols?: string | string[],
  ): WebSocketLike {
    try {
      return new WebSocket(url, protocols);
    } catch (error) {
      if (!warnedAboutUnavailableSocket) {
        warnedAboutUnavailableSocket = true;
        console.warn(
          "[realtime] WebSocket unavailable; continuing without live updates:",
          error,
        );
      }
      return createDisabledSocket(url);
    }
  } as unknown as WebSocketLikeConstructor;
}

/** Exposed for tests that need to reset the one-time warning guard. */
export function __resetRealtimeTransportWarningForTests() {
  warnedAboutUnavailableSocket = false;
}
