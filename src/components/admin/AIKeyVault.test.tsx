import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AIKeyVault from "@/components/admin/AIKeyVault";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetch: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { email: "admin@rutex.test" } }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: mocks.getSession } },
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

const geminiA = {
  id: "gemini-a",
  label: "Gemini Primary",
  key_preview: "••••••••••••aaaa",
  provider: "gemini",
  priority: 1,
  is_active: true,
  token_exhausted: false,
  last_error: null,
  consecutive_failures: 0,
  cooldown_until: null,
  total_requests: 10,
  total_tokens_used: 1000,
  last_used_at: null,
  exhausted_at: null,
  created_at: "2026-12-10T00:00:00.000Z",
};

const geminiB = {
  ...geminiA,
  id: "gemini-b",
  label: "Gemini Backup",
  key_preview: "••••••••••••bbbb",
  priority: 2,
};

const groqX = {
  ...geminiA,
  id: "groq-x",
  label: "Groq Only",
  key_preview: "••••••••••••xxxx",
  provider: "groq",
  priority: 1,
};

const emptySummary = {
  totalRequests: 0,
  totalTokens: 0,
  activeKeysCount: 0,
  totalKeysCount: 0,
  currentActiveKey: null,
  byFeature: [],
  byKey: [],
  dailyUsage: [],
};

function jsonResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  } as Response;
}

type ActionHandler = (body: Record<string, unknown>) => Response | Promise<Response>;

function mockAdminActions(overrides: Partial<Record<string, ActionHandler>> = {}) {
  mocks.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    const action = String(body.action);
    if (overrides[action]) return overrides[action](body);
    if (action === "list-keys") return jsonResponse({ keys: [geminiA, geminiB, groqX] });
    if (action === "get-usage-summary") return jsonResponse(emptySummary);
    if (action === "get-key-health") return jsonResponse({ health: [] });
    if (action === "get-recent-logs") return jsonResponse({ logs: [] });
    if (action === "test-key") return jsonResponse({ ok: false, error: "Invalid API key" });
    if (action === "reorder-keys") return jsonResponse({ success: true });
    if (action === "delete-key") return jsonResponse({ success: true });
    return jsonResponse({});
  });
}

describe("AIKeyVault", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    // jsdom does not implement AbortSignal.timeout; the fetch mock ignores the
    // signal, so a plain controller signal is enough for these tests.
    if (typeof AbortSignal.timeout !== "function") {
      Object.defineProperty(AbortSignal, "timeout", {
        configurable: true,
        writable: true,
        value: () => new AbortController().signal,
      });
    }
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: "admin-token" } } });
    mocks.fetch.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
    vi.stubGlobal("fetch", mocks.fetch as unknown as typeof fetch);
    mockAdminActions();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads keys even when health fails and only reorders inside the clicked provider", async () => {
    mockAdminActions({
      "get-key-health": () => jsonResponse({ error: "health unavailable" }, 500),
    });
    render(<AIKeyVault />);
    expect(await screen.findByText("Gemini Primary")).toBeInTheDocument();
    expect(screen.getByText("Groq Only")).toBeInTheDocument();
    expect(screen.getByText("Advance key warnings")).toBeInTheDocument();
    expect(screen.getByText("Only one healthy Groq key")).toBeInTheDocument();

    const moveButtons = screen.getAllByTitle("Move up in this provider's pool");
    // Keys are grouped by provider: Gemini A (#1), Gemini B (#2), Groq X (#1).
    expect(moveButtons[0]).toBeDisabled();
    expect(moveButtons[1]).not.toBeDisabled();
    expect(moveButtons[2]).toBeDisabled();

    fireEvent.click(moveButtons[1]);
    await waitFor(() => {
      const reorderCall = mocks.fetch.mock.calls.find(([, init]) =>
        String(init?.body ?? "").includes('"action":"reorder-keys"'));
      expect(reorderCall).toBeTruthy();
      const body = JSON.parse(String(reorderCall?.[1]?.body)) as { orderedIds: string[] };
      expect(body.orderedIds).toEqual(["gemini-b", "gemini-a"]);
    });
  });

  it("surfaces the backend test-key error without retrying or wiping the key list", async () => {
    render(<AIKeyVault />);
    await screen.findByText("Gemini Primary");

    const testButtons = screen.getAllByTitle("Test this key live");
    fireEvent.click(testButtons[0]);
    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith(
        expect.stringContaining("Invalid API key"),
        expect.anything(),
      );
    });
    expect(screen.getByText("Gemini Primary")).toBeInTheDocument();
  });

  it("keeps the last known keys and warns when a refresh partially fails", async () => {
    render(<AIKeyVault />);
    await screen.findByText("Gemini Primary");

    mockAdminActions({
      "get-recent-logs": () => jsonResponse({ error: "logs unavailable" }, 500),
    });
    fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Some key vault data couldn't be refreshed. Showing the last known values.",
      );
    });
    expect(screen.getByText("Gemini Primary")).toBeInTheDocument();
  });

  it("does not delete when the confirmation is cancelled", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<AIKeyVault />);
    await screen.findByText("Gemini Primary");

    fireEvent.click(screen.getAllByTitle("Delete")[0]);
    expect(confirmSpy).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.fetch.mock.calls.some(([, init]) =>
      String(init?.body ?? "").includes('"action":"delete-key"'))).toBe(false);
  });
});
