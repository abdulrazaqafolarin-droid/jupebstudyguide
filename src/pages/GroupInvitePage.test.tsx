import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import GroupInvitePage from "./GroupInvitePage";

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
  },
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn() },
}));

const TOKEN = "a".repeat(64);

function renderInvite() {
  return render(
    <MemoryRouter initialEntries={[`/group-invite/${TOKEN}?program=jamb`]}>
      <Routes>
        <Route path="/group-invite/:token" element={<GroupInvitePage />} />
        <Route path="/download" element={<div>Download destination</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("GroupInvitePage", () => {
  beforeEach(() => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
  });

  it("sends browser visitors to the install page instead of the web join screen", async () => {
    renderInvite();

    expect(await screen.findByText("Download destination")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sign in to join group/i })).not.toBeInTheDocument();
  });

  it("keeps the join screen inside the installed app", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);

    renderInvite();

    expect(await screen.findByText(/You’re invited to a group/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sign in to join group/i })).toBeInTheDocument();
  });
});
