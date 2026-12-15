import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DownloadApp from "./DownloadApp";
import { fetchLatestRelease, getInstalledVersion } from "@/lib/app-updater";

vi.mock("@/lib/app-updater", () => ({
  fetchLatestRelease: vi.fn(),
  getInstalledVersion: vi.fn(),
  isNewer: vi.fn(),
}));

vi.mock("@/components/subscription/SubscriptionPlans", () => ({
  SubscriptionPlans: ({ programId }: { programId: string }) => (
    <div>Plans for {programId}</div>
  ),
}));

const TOKEN = "a".repeat(64);
const RELEASE = {
  versionCode: 334301,
  versionName: "2.0.1343.1",
  commit: "b258bcf",
  builtAt: "2026-12-15T19:53:32.736899+00:00",
  url: "https://example.supabase.co/rutex-master-next-334301.apk",
  sha256: "f".repeat(64),
};

const UPDATED_RELEASE = {
  ...RELEASE,
  versionCode: 334701,
  versionName: "2.0.1347.1",
  commit: "abcdef0",
  url: "https://example.supabase.co/rutex-master-next-334701.apk",
};

describe("DownloadApp invite landing", () => {
  const originalUserAgent = window.navigator.userAgent;

  beforeEach(() => {
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (Linux; Android 13; Pixel 7)",
    });
    vi.mocked(fetchLatestRelease).mockResolvedValue(RELEASE);
    vi.mocked(getInstalledVersion).mockResolvedValue(null);
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: originalUserAgent,
    });
    vi.restoreAllMocks();
  });

  it("keeps the invite, refreshes to the newest APK, and reassures after the download click", async () => {
    vi.mocked(fetchLatestRelease)
      .mockResolvedValueOnce(RELEASE)
      .mockResolvedValueOnce(UPDATED_RELEASE);

    render(
      <MemoryRouter initialEntries={[`/download?invite=${TOKEN}&program=jamb`]}>
        <DownloadApp />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/You’re invited to a study group/i)).toBeInTheDocument();
    expect(screen.getByText("Plans for jamb")).toBeInTheDocument();
    expect(await screen.findByText(/Latest version: v2\.0\.1343\.1/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open my invite/i })).toHaveAttribute(
      "href",
      `com.rutex.jupebmaster://group-invite/${TOKEN}?program=jamb`,
    );

    const clickedHrefs: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedHrefs.push(this.href);
    });

    fireEvent.click(screen.getByRole("button", { name: /Download APK/i }));

    expect(screen.getByText(/Seeing an “unsafe app” warning\?/i)).toBeInTheDocument();
    await waitFor(() => expect(clickedHrefs).toContain(UPDATED_RELEASE.url));
    expect(await screen.findByText(/Latest version: v2\.0\.1347\.1/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Join this group in your browser/i })).toHaveAttribute(
      "href",
      `/group-invite/${TOKEN}?program=jamb&web=1`,
    );
  });
});
