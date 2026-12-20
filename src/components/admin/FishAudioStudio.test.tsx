import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FishAudioStudio from "@/components/admin/FishAudioStudio";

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

const fishKey = {
  id: "fish-1",
  label: "Primary Fish",
  key_preview: "••••••••••••abcd",
  provider: "fish",
  priority: 1,
  is_active: true,
  token_exhausted: false,
  last_error: null,
  consecutive_failures: 0,
  cooldown_until: null,
  total_requests: 12,
  total_tokens_used: 0,
  last_used_at: null,
  exhausted_at: null,
  created_at: "2026-12-10T00:00:00.000Z",
};

const backupFishKey = {
  ...fishKey,
  id: "fish-2",
  label: "Backup Fish",
  key_preview: "••••••••••••wxyz",
  priority: 2,
};

function jsonResponse(data: unknown) {
  return { json: async () => data } as Response;
}

describe("FishAudioStudio", () => {
  let addedFishKey: typeof fishKey | null = null;

  beforeEach(() => {
    addedFishKey = null;
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "admin-token" } },
    });
    mocks.fetch.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
    globalThis.fetch = mocks.fetch as unknown as typeof fetch;

    mocks.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { action: string };
      if (body.action === "list-keys") {
        return jsonResponse({
          keys: [
            fishKey,
            backupFishKey,
            ...(addedFishKey ? [addedFishKey] : []),
            {
              ...fishKey,
              id: "gemini-1",
              label: "Gemini Key",
              provider: "gemini",
            },
          ],
        });
      }
      if (body.action === "get-key-health") {
        return jsonResponse({
          health: [
            {
              keyId: "fish-1",
              requests: 10,
              successes: 9,
              quotaErrors: 0,
              errors: 1,
              successRate: 0.9,
            },
          ],
        });
      }
      if (body.action === "test-key") {
        return jsonResponse({
          ok: true,
          provider: "Fish Audio",
          model: "s3-pro-free",
          latencyMs: 420,
        });
      }
      if (body.action === "add-key") {
        addedFishKey = {
          ...fishKey,
          id: "fish-3",
          label: "New Fish",
          priority: 3,
        };
        return jsonResponse({ key: addedFishKey });
      }
      if (body.action === "update-key") {
        return jsonResponse({ key: { ...fishKey, is_active: false } });
      }
      if (body.action === "reset-exhausted") {
        return jsonResponse({ key: { ...fishKey, token_exhausted: false } });
      }
      if (body.action === "reorder-keys") {
        return jsonResponse({ success: true });
      }
      return jsonResponse({ error: `Unexpected action ${body.action}` });
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("shows only Fish Audio keys and their health", async () => {
    render(<FishAudioStudio />);

    expect(await screen.findByText("Primary Fish")).toBeInTheDocument();
    expect(screen.getByText("Backup Fish")).toBeInTheDocument();
    expect(screen.queryByText("Gemini Key")).not.toBeInTheDocument();
    expect(screen.getByText(/90% ok/i)).toBeInTheDocument();
    expect(screen.getByText("Fish Audio Studio")).toBeInTheDocument();
    expect(screen.getByText("Healthy keys")).toBeInTheDocument();
  });

  it("shows an advance warning when the Fish pool has no failover capacity", async () => {
    mocks.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { action: string };
      if (body.action === "list-keys") return jsonResponse({ keys: [fishKey] });
      if (body.action === "get-key-health") return jsonResponse({ health: [] });
      return jsonResponse({});
    });
    render(<FishAudioStudio />);

    expect(await screen.findByText("Advance key warnings")).toBeInTheDocument();
    expect(screen.getByText(/Only one healthy Fish Audio key/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /add replacement key/i }));
    expect(screen.getByPlaceholderText("e.g. Primary, Backup, Team")).toBeInTheDocument();
  });

  it("adds a Fish key and immediately runs the live test", async () => {
    render(<FishAudioStudio />);
    await screen.findByText("Primary Fish");

    fireEvent.click(screen.getByRole("button", { name: /add fish key/i }));
    fireEvent.change(screen.getByPlaceholderText("e.g. Primary, Backup, Team"), {
      target: { value: "New Fish" },
    });
    fireEvent.change(screen.getByPlaceholderText("sk-fish-…"), {
      target: { value: "sk-fish-test-value" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save & test/i }));

    await waitFor(() => {
      const addCall = mocks.fetch.mock.calls.find(
        ([, init]) => JSON.parse(String((init as RequestInit).body)).action === "add-key",
      );
      expect(addCall).toBeTruthy();
      const payload = JSON.parse(String((addCall?.[1] as RequestInit).body));
      expect(payload.provider).toBe("fish");
      expect(payload.apiKey).toBe("sk-fish-test-value");
    });

    await waitFor(() => {
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        expect.stringContaining('"New Fish" works'),
      );
    });
    expect(await screen.findByText("New Fish")).toBeInTheDocument();
  });

  it("runs a live test from an existing key", async () => {
    render(<FishAudioStudio />);
    await screen.findByText("Primary Fish");

    fireEvent.click(screen.getByRole("button", { name: "Test Primary Fish" }));

    await waitFor(() => {
      const testCall = mocks.fetch.mock.calls.find(
        ([, init]) => JSON.parse(String((init as RequestInit).body)).action === "test-key",
      );
      expect(testCall).toBeTruthy();
    });

    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      expect.stringContaining('"Primary Fish" works'),
    );
  });
});
