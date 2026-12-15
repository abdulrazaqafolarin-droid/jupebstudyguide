import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { NativeInviteDeepLinkBridge } from "./NativeInviteDeepLinkBridge";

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

function renderBridge() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <NativeInviteDeepLinkBridge />
      <Routes>
        <Route path="/" element={<div>Home</div>} />
        <Route path="/group-invite/:token" element={<div>Invite route</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("NativeInviteDeepLinkBridge", () => {
  beforeEach(() => {
    appState.launchUrl = "";
    appState.listener = null;
    appState.removed = false;
  });

  it("routes a cold App Link launch straight to the invite", async () => {
    appState.launchUrl = `https://rutexjupebmaster.vercel.app/group-invite/${TOKEN}?program=jamb`;

    renderBridge();

    expect(await screen.findByText("Invite route")).toBeInTheDocument();
  });

  it("routes a warm App Link launch and ignores unrelated URLs", async () => {
    renderBridge();

    await waitFor(() => expect(appState.listener).toBeTruthy());

    act(() => {
      appState.listener?.({ url: "com.rutex.jupebmaster://auth?code=unrelated" });
    });
    expect(screen.getByText("Home")).toBeInTheDocument();

    act(() => {
      appState.listener?.({
        url: `com.jupeb.master://group-invite/${TOKEN}?program=jupeb`,
      });
    });

    expect(await screen.findByText("Invite route")).toBeInTheDocument();
  });
});
