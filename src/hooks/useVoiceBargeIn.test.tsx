import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoiceBargeIn } from "./useVoiceBargeIn";

let analyser: FakeAnalyser | null = null;
let mediaRequests: ReturnType<typeof vi.fn>;
let trackStops: ReturnType<typeof vi.fn>[] = [];

class FakeAnalyser {
  fftSize = 0;
  smoothingTimeConstant = 1;
  loud = false;
  connect = vi.fn();
  disconnect = vi.fn();

  getByteTimeDomainData(samples: Uint8Array) {
    samples.fill(this.loud ? 228 : 128);
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state = "suspended";
  destination = {};
  resume = vi.fn(async () => {
    this.state = "running";
  });
  close = vi.fn(async () => undefined);
  createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
  createAnalyser = vi.fn(() => {
    analyser = new FakeAnalyser();
    return analyser;
  });
  createGain = vi.fn(() => ({
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));

  constructor() {
    FakeAudioContext.instances.push(this);
  }
}

function Harness({
  enabled,
  onBargeIn,
}: {
  enabled: boolean;
  onBargeIn: () => void;
}) {
  useVoiceBargeIn({ enabled, onBargeIn, pollMs: 45 });
  return null;
}

async function flushPromises() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("useVoiceBargeIn", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    analyser = null;
    FakeAudioContext.instances = [];
    trackStops = [];
    mediaRequests = vi.fn(async () => {
      const stop = vi.fn();
      trackStops.push(stop);
      return { getTracks: () => [{ stop }] };
    });
    vi.stubGlobal("AudioContext", FakeAudioContext);
    Object.defineProperty(window.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: mediaRequests },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window.navigator, "mediaDevices");
  });

  it("requests an echo-cancelled stream only while enabled", async () => {
    const onBargeIn = vi.fn();
    const { rerender, unmount } = render(<Harness enabled={false} onBargeIn={onBargeIn} />);
    await flushPromises();
    expect(mediaRequests).not.toHaveBeenCalled();

    rerender(<Harness enabled onBargeIn={onBargeIn} />);
    await flushPromises();
    expect(mediaRequests).toHaveBeenCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    expect(FakeAudioContext.instances[0]?.createMediaStreamSource).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.instances[0]?.resume).toHaveBeenCalled();

    unmount();
    expect(trackStops[0]).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.instances[0]?.close).toHaveBeenCalled();
  });

  it("ignores background noise and short blips, then fires once on sustained speech", async () => {
    const onBargeIn = vi.fn();
    const { unmount } = render(<Harness enabled onBargeIn={onBargeIn} />);
    await flushPromises();
    expect(analyser).not.toBeNull();

    // Room tone for 200ms.
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(onBargeIn).not.toHaveBeenCalled();

    // A single 45ms syllable is not enough.
    analyser!.loud = true;
    await act(async () => {
      vi.advanceTimersByTime(45);
    });
    analyser!.loud = false;
    await act(async () => {
      vi.advanceTimersByTime(180);
    });
    expect(onBargeIn).not.toHaveBeenCalled();

    // Sustained voice (>150ms) opens the gate and tears the monitor down.
    analyser!.loud = true;
    await act(async () => {
      vi.advanceTimersByTime(180);
    });
    expect(onBargeIn).toHaveBeenCalledTimes(1);
    expect(trackStops[0]).toHaveBeenCalled();
    expect(analyser!.disconnect).toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(onBargeIn).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("stays silent when microphone access is unavailable", async () => {
    mediaRequests.mockRejectedValueOnce(new Error("Permission denied"));
    const onBargeIn = vi.fn();
    render(<Harness enabled onBargeIn={onBargeIn} />);
    await flushPromises();
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(onBargeIn).not.toHaveBeenCalled();
  });
});
