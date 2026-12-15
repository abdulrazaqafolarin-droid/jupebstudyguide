import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Chat from "./Chat";

const CONVERSATION_ID = "0b7e6f2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b";

const mocks = vi.hoisted(() => {
  const chat = {
    activeConversation: null as string | null,
    conversations: [],
    loading: false,
    openConversation: vi.fn(),
    setActiveConversation: vi.fn(),
    searchUsers: vi.fn().mockResolvedValue([]),
    startConversation: vi.fn(),
    deleteConversation: vi.fn(),
    markingRead: new Set<string>(),
    staleUnread: new Set<string>(),
    totalUnreadCount: 0,
    messages: [],
    messagesLoading: false,
    sendMessage: vi.fn(),
    sendImage: vi.fn(),
    sendFile: vi.fn(),
    sendReaction: vi.fn(),
    forwardMessage: vi.fn(),
    editMessage: vi.fn(),
    deleteMessage: vi.fn(),
    pushMessage: vi.fn(),
    uploadImage: vi.fn(),
    uploadFile: vi.fn(),
    hasMoreMessages: false,
    loadingMore: false,
    loadMoreMessages: vi.fn(),
    broadcastMessage: vi.fn(),
    queueVoiceNote: vi.fn(),
    hideMessage: vi.fn(),
    pendingCount: 0,
    flushOfflineQueue: vi.fn(),
  };

  const friends = {
    incomingRequests: [],
    friends: [],
    outgoingRequests: [],
    sendRequest: vi.fn(),
    respondToRequest: vi.fn(),
    cancelRequest: vi.fn(),
  };

  const presence = {
    setActiveConversation: vi.fn(),
    isOnline: vi.fn(() => false),
    isTyping: vi.fn(() => false),
    getLastSeen: vi.fn(() => null),
    setTyping: vi.fn(),
    setRecordingVn: vi.fn(),
    isRecordingVn: false,
  };

  return { chat, friends, presence };
});

vi.mock("@/hooks/useChat", () => ({
  useChat: () => mocks.chat,
}));

vi.mock("@/hooks/useRealtimeChat", () => ({
  useRealtimeChat: vi.fn(),
}));

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => mocks.friends,
}));

vi.mock("@/contexts/PresenceContext", () => ({
  usePresenceContext: () => mocks.presence,
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));

vi.mock("@/contexts/NotificationsContext", () => ({
  useNotificationsContext: () => ({ markReadByKind: vi.fn() }),
}));

vi.mock("@/contexts/ExamProgramContext", () => ({
  useExamProgram: () => ({ isJambWorkspace: false, programId: "jamb" }),
}));

vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

vi.mock("@/components/chat/ChatSidebar", () => ({
  ChatSidebar: () => <div>Chat sidebar</div>,
}));

vi.mock("@/components/chat/ChatArea", () => ({
  ChatArea: () => <div>Chat area</div>,
}));

vi.mock("@/components/profile/UserProfileDialog", () => ({
  UserProfileDialog: () => null,
}));

describe("Chat route selection", () => {
  beforeEach(() => {
    mocks.chat.openConversation.mockClear();
  });

  it("opens the conversation named in the route parameter", async () => {
    render(
      <MemoryRouter initialEntries={[`/chat/${CONVERSATION_ID}`]}>
        <Routes>
          <Route path="/chat/:conversationId?" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(mocks.chat.openConversation).toHaveBeenCalledWith(CONVERSATION_ID),
    );
  });
});
