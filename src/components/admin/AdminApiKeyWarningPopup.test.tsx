import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApiKeyWarningPopup } from "@/components/admin/AdminApiKeyWarningPopup";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetch: vi.fn(),
  navigate: vi.fn(),
  state: {
    user: { email: "owner@rutex.test" } as { email: string } | null,
  },
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mocks.state.user }),
}));

vi.mock("@/lib/adminEmail", () => ({
  isEstablishedAdminAccount: (email?: string | null) =>
    Boolean(email && email.trim().toLowerCase() === "owner@rutex.test"),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: mocks.getSession } },
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

const geminiKey = {
  id: "gemini-1",
  label: "Gemini Primary",
  provider: "gemini",
  is_active: true,
  token_exhausted: false,
  cooldown_until: null,
  consecutive_failures: 0,
  revive_count: 0,
  exhausted_cause: null,
};

const fishKey = {
  ...geminiKey,
  id: "fish-1",
  label: "Fish Primary",
  provider: "fish",
};

function jsonResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  } as Response;
}

function mockAdminActions(keys: unknown[] = [geminiKey], health: unknown[] = []) {
  mocks.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (body.action === "list-keys") return jsonResponse({ keys });
    if (body.action === "get-key-health") return jsonResponse({ health });
    if (body.action === "get-recent-logs") return jsonResponse({ logs: [] });
    return jsonResponse({ error: `Unexpected action ${String(body.action)}` }, 400);
  });
}

describe("AdminApiKeyWarningPopup", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    mocks.state.user = { email: "owner@rutex.test" };
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: "admin-token" } } });
    mocks.fetch.mockReset();
    mocks.navigate.mockReset();
    mockAdminActions();
    vi.stubGlobal("fetch", mocks.fetch as unknown as typeof fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("does not fetch or render for a non-admin learner", async () => {
    mocks.state.user = { email: "student@rutex.test" };
    render(<AdminApiKeyWarningPopup />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows API key warnings as an admin-only pop-up and opens the API vault", async () => {
    mockAdminActions([geminiKey, fishKey]);
    render(<AdminApiKeyWarningPopup />);

    expect(await screen.findByText("Only one healthy Gemini key")).toBeInTheDocument();
    expect(screen.getByText("Only one healthy Fish Audio key")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/visible only to the admin/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /open voice studio/i }));
    expect(mocks.navigate).toHaveBeenCalledWith("/admin?section=voice");
  });

  it("dismisses the pop-up without reopening for the same warning set", async () => {
    render(<AdminApiKeyWarningPopup />);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^dismiss$/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("stays quiet when the admin key pools are healthy", async () => {
    mockAdminActions([
      geminiKey,
      { ...geminiKey, id: "gemini-2", label: "Gemini Backup" },
      fishKey,
      { ...fishKey, id: "fish-2", label: "Fish Backup" },
    ]);
    render(<AdminApiKeyWarningPopup />);

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
