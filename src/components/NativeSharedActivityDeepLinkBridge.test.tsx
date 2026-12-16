import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { NativeSharedActivityDeepLinkBridge } from "./NativeSharedActivityDeepLinkBridge";

type UrlListener = (event: { url: string }) => void;

const appState = vi.hoisted(() => ({
  launchUrl: "",
  listener: null as UrlListener | null,
  removed: false,
}));

vi.mock("@capacitor/app", () => ({
  App: {
    getLaunchUrl: async () =>
      appState.launchUrl ? { url: appState.launchUrl } : undefined,
    addListener: async (_eventName: string, listener: UrlListener) => {
      appState.listener = listener;
      return {
        remove: () => {
          appState.removed = true;
        },
      };
    },
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => "android",
  },
}));

const TOKEN = "a".repeat(64);
const CONVERSATION = "11111111-2222-4333-8444-555555555555";
const INVITE = "b".repeat(64);

function LocationProbe() {
  const location = useLocation();
  return <div>{`${location.pathname}${location.search}`}</div>;
}

function renderBridge() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <NativeSharedActivityDeepLinkBridge />
      <Routes>
        <Route path="/" element={<div>Home</div>} />
        <Route path="/shared-activity/:token" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("NativeSharedActivityDeepLinkBridge", () => {
  beforeEach(() => {
    appState.launchUrl = "";
    appState.listener = null;
    appState.removed = false;
  });

  it("routes a cold App Link launch with its conversation context", async () => {
    appState.launchUrl =
      `https://rutexjupebmaster.vercel.app/shared-activity/${TOKEN}` +
      `?conversation=${CONVERSATION}&group_invite=${INVITE}`;

    renderBridge();

    expect(
      await screen.findByText(
        `/shared-activity/${TOKEN}?conversation=${CONVERSATION}&group_invite=${INVITE}`,
      ),
    ).toBeInTheDocument();
  });

  it("routes a warm custom-scheme link and ignores unrelated URLs", async () => {
    renderBridge();
    await waitFor(() => expect(appState.listener).toBeTruthy());

    act(() => {
      appState.listener?.({ url: "com.rutex.jupebmaster://group-invite/abc" });
    });
    expect(screen.getByText("Home")).toBeInTheDocument();

    act(() => {
      appState.listener?.({
        url: `com.jupeb.master://shared-activity/${TOKEN}?conversation=${CONVERSATION}`,
      });
    });

    expect(
      await screen.findByText(
        `/shared-activity/${TOKEN}?conversation=${CONVERSATION}`,
      ),
    ).toBeInTheDocument();
  });
});
