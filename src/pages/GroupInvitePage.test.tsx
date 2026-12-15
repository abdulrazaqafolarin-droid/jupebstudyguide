import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { supabase } from "@/integrations/supabase/client";
import GroupInvitePage from "./GroupInvitePage";

const authState = vi.hoisted(() => ({
  user: null as { id: string } | null,
  loading: false,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
  },
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => authState,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn() },
}));

const TOKEN = "a".repeat(64);
const CONVERSATION_ID = "0b7e6f2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b";

function ChatDestination() {
  const { conversationId } = useParams<{ conversationId: string }>();
  return <div>Chat {conversationId}</div>;
}

function renderInvite() {
  return render(
    <MemoryRouter initialEntries={[`/group-invite/${TOKEN}?program=jamb`]}>
      <Routes>
        <Route path="/group-invite/:token" element={<GroupInvitePage />} />
        <Route path="/jamb/chat/:conversationId" element={<ChatDestination />} />
        <Route path="/download" element={<div>Download destination</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("GroupInvitePage", () => {
  beforeEach(() => {
    authState.user = null;
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(supabase.rpc).mockReset();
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

  it("opens the joined group's chat after a successful native join", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    authState.user = { id: "user-1" };
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: CONVERSATION_ID,
      error: null,
    } as never);

    renderInvite();

    fireEvent.click(await screen.findByRole("button", { name: /Join group/i }));

    expect(await screen.findByText(`Chat ${CONVERSATION_ID}`)).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith("join_group_by_invite", { p_token: TOKEN });
  });
});
