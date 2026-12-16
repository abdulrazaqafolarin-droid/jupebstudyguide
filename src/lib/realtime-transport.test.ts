import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetRealtimeTransportWarningForTests,
  createSafeRealtimeTransport,
} from "./realtime-transport";

describe("createSafeRealtimeTransport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    __resetRealtimeTransportWarningForTests();
  });

  it("passes through to the native WebSocket when it is available", () => {
    class FakeWebSocket {
      url: string | URL;
      protocols?: string | string[];

      constructor(url: string | URL, protocols?: string | string[]) {
        this.url = url;
        this.protocols = protocols;
      }

      close() {}
      send() {}
    }

    vi.stubGlobal("WebSocket", FakeWebSocket);

    const transport = createSafeRealtimeTransport();
    const socket = new transport!("wss://example.supabase.co/realtime/v1", "x");

    expect(socket).toBeInstanceOf(FakeWebSocket);
    expect((socket as unknown as FakeWebSocket).url).toBe(
      "wss://example.supabase.co/realtime/v1",
    );
  });

  it("returns a harmless disabled socket when Safari refuses the connection", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        }
      },
    );

    const transport = createSafeRealtimeTransport();
    const socket = new transport!("wss://example.supabase.co/realtime/v1");

    expect(socket.readyState).toBe(3);
    expect(socket.url).toBe("wss://example.supabase.co/realtime/v1");
    expect(() => {
      socket.send("test");
      socket.close();
    }).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);

    // The warning should not flood the console on every reconnect attempt.
    new transport!("wss://example.supabase.co/realtime/v1");
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
