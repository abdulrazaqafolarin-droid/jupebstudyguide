import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SubscribeStatus = "SUBSCRIBED" | "CHANNEL_ERROR" | "CLOSED" | "TIMED_OUT";
type SubscribeCallback = (status: SubscribeStatus, error?: Error) => void;

interface FakeChannelRecord {
  topic: string;
  channel: {
    topic: string;
    on: ReturnType<typeof vi.fn>;
    subscribe: ReturnType<typeof vi.fn>;
    track: ReturnType<typeof vi.fn>;
    untrack: ReturnType<typeof vi.fn>;
    presenceState: ReturnType<typeof vi.fn>;
  };
  callbacks: SubscribeCallback[];
}

const mocks = vi.hoisted(() => ({
  user: { id: "user-1" },
  channels: [] as FakeChannelRecord[],
  supabase: {
    channel: vi.fn(),
    removeChannel: vi.fn(),
    from: vi.fn(),
    rpc: vi.fn(),
  },
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: mocks.supabase }));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mocks.user }),
}));

import { PresenceProvider } from "./PresenceContext";

function createFakeChannel(topic: string): FakeChannelRecord {
  const callbacks: SubscribeCallback[] = [];
  const channel = {
    topic,
    on: vi.fn(),
    subscribe: vi.fn((callback?: SubscribeCallback) => {
      if (callback) callbacks.push(callback);
      return channel;
    }),
    track: vi.fn(() => Promise.resolve("ok")),
    untrack: vi.fn(() => Promise.resolve("ok")),
    presenceState: vi.fn(() => ({})),
  };
  channel.on.mockReturnValue(channel);
  const record = { topic, channel, callbacks };
  mocks.channels.push(record);
  return record;
}

describe("PresenceProvider channel lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mocks.channels.length = 0;
    mocks.supabase.channel.mockImplementation((topic: string) => createFakeChannel(topic).channel);
    mocks.supabase.removeChannel.mockImplementation(async (channel: FakeChannelRecord["channel"]) => {
      const record = mocks.channels.find((candidate) => candidate.channel === channel);
      // Mirror realtime-js: unsubscribing immediately triggers the channel's
      // close callbacks before removeChannel's promise settles.
      for (const callback of record?.callbacks.slice() ?? []) callback("CLOSED");
      return "ok";
    });
    mocks.supabase.rpc.mockResolvedValue({ data: [], error: null });
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const updateEq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn(() => ({ eq: updateEq }));
    mocks.supabase.from.mockReturnValue({ upsert, update });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("removes a failed channel once even when unsubscribe emits CLOSED synchronously", async () => {
    const { unmount } = render(
      <PresenceProvider>
        <div />
      </PresenceProvider>,
    );

    const first = mocks.channels.find((record) => record.topic === "chat-presence");
    expect(first).toBeDefined();
    expect(first?.callbacks).toHaveLength(1);

    act(() => {
      first?.callbacks[0]("CHANNEL_ERROR", new Error("socket reopened"));
    });

    const firstRemovals = mocks.supabase.removeChannel.mock.calls.filter(
      ([channel]) => channel === first?.channel,
    );
    expect(firstRemovals).toHaveLength(1);

    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    });

    const presenceChannels = mocks.channels.filter((record) => record.topic === "chat-presence");
    expect(presenceChannels).toHaveLength(2);

    await act(async () => {
      presenceChannels[1].callbacks[0]("SUBSCRIBED");
      await Promise.resolve();
    });
    expect(presenceChannels[1].channel.track).toHaveBeenCalled();

    unmount();
  });
});
