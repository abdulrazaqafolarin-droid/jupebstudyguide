import { lazy, Suspense, useEffect } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";

import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { AuthProvider } from "@/contexts/AuthContext";
import { NotificationsProvider } from "@/contexts/NotificationsContext";
import { ChatUnreadProvider } from "@/contexts/ChatUnreadContext";
import { PushNotificationsProvider } from "@/contexts/PushNotificationsContext";
import { NativeNotificationBridge } from "@/components/NativeNotificationBridge";
import { NativeAuthDeepLinkBridge } from "@/components/NativeAuthDeepLinkBridge";
import { NativeInviteDeepLinkBridge } from "@/components/NativeInviteDeepLinkBridge";
import { NativeSharedActivityDeepLinkBridge } from "@/components/NativeSharedActivityDeepLinkBridge";
import { NativeSharedQuizDeepLinkBridge } from "@/components/NativeSharedQuizDeepLinkBridge";
import { TelemetryMonitor } from "@/components/TelemetryMonitor";
import { AutoCloudBackup } from "@/components/AutoCloudBackup";
import { CaptureProtectionController } from "@/components/CaptureProtectionController";
import ProtectedRoute, { AdminRoute } from "@/components/ProtectedRoute";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import BottomNav from "@/components/BottomNav";
import InstallPrompt from "./components/InstallPrompt";
import SWUpdatePrompt from "./components/SWUpdatePrompt";
import AppUpdatePrompt from "./components/AppUpdatePrompt";
import { ProfilePhotoViewerProvider } from "@/components/ProfilePhotoViewer";
import { InAppNotificationBar } from "@/components/InAppNotificationBar";
import { AdminApiKeyWarningPopup } from "@/components/admin/AdminApiKeyWarningPopup";
import { PresenceProvider } from "@/contexts/PresenceContext";
import { ExamProgramProvider, useExamProgram } from "@/contexts/ExamProgramContext";

type WindowAppearancePlugin = {
  setSystemBarSurface(options: { color: string }): Promise<void>;
};

const WindowAppearance = registerPlugin<WindowAppearancePlugin>("WindowAppearance");

const Index = lazy(() => import("./pages/Index"));
const Auth = lazy(() => import("./pages/Auth"));
const GroupInvitePage = lazy(() => import("./pages/GroupInvitePage"));
const SharedActivityPage = lazy(() => import("./pages/SharedActivityPage"));
const SharedQuizPage = lazy(() => import("./pages/SharedQuizPage"));
const MySharedCbtsPage = lazy(() => import("./pages/MySharedCbtsPage"));
const CreateSharedCbtPage = lazy(() => import("./pages/CreateSharedCbtPage"));
const Chat = lazy(() => import("./pages/Chat"));
const Profile = lazy(() => import("./pages/Profile"));
const SettingsProfile = lazy(() => import("./pages/SettingsProfile"));
const SecuritySettings = lazy(() => import("./pages/SecuritySettings"));
const LeaderboardPage = lazy(() => import("./pages/LeaderboardPage"));
const NotFound = lazy(() => import("./pages/NotFound"));
const FloatingAITutor = lazy(() =>
  import("./components/FloatingAITutor").then((m) => ({ default: m.FloatingAITutor }))
);
const AchievementsPage = lazy(() => import("./pages/AchievementsPage"));
const StudyStatsDashboard = lazy(() => import("./pages/StudyStatsDashboard"));
const DiscoverPage = lazy(() => import("./pages/DiscoverPage"));
const StudyPastQuestions = lazy(() => import("./pages/StudyPastQuestions"));
const FriendsPage = lazy(() => import("./pages/FriendsPage"));
const DownloadApp = lazy(() => import("./pages/DownloadApp"));
const InstallPWA = lazy(() => import("./pages/InstallPWA"));
const ActivationCodes = lazy(() => import("./pages/admin/ActivationCodes"));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const SyllabusPage = lazy(() => import("./pages/SyllabusPage"));
const StudyChatPage = lazy(() => import("./pages/StudyChatPage"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const ExamProgramSelectionPage = lazy(() => import("./pages/ExamProgramSelectionPage"));
const JambHomePage = lazy(() => import("./pages/jamb/JambHomePage"));
const JambPastQuestionsPage = lazy(() => import("./pages/jamb/JambPastQuestionsPage"));
const JambStudyPage = lazy(() => import("./pages/jamb/JambStudyPage"));
const JambCbtSetupPage = lazy(() => import("./pages/jamb/JambCbtSetupPage"));
const JambCbtPage = lazy(() => import("./pages/jamb/JambCbtPage"));
const JambAITutorPage = lazy(() => import("./pages/jamb/JambAITutorPage"));
const JambSyllabusPage = lazy(() => import("./pages/jamb/JambSyllabusPage"));
const Jamb30DaySyllabusPage = lazy(() => import("./pages/jamb/Jamb30DaySyllabusPage"));
const JambAchievementsPage = lazy(() => import("./pages/jamb/JambAchievementsPage"));
const JambStatsPage = lazy(() => import("./pages/jamb/JambStatsPage"));
const JambLeaderboardPage = lazy(() => import("./pages/jamb/JambLeaderboardPage"));
const JambDailyMissionPage = lazy(() => import("./pages/jamb/JambDailyMissionPage"));
const JambAdminQuestionPage = lazy(() => import("./pages/admin/JambQuestionBankAdminPage"));
const WhiteboardTutorPage = lazy(() => import("./pages/WhiteboardTutorPage"));
const JambFloatingAITutor = lazy(() =>
  import("./components/JambFloatingAITutor").then((m) => ({ default: m.JambFloatingAITutor }))
);

const JAMB_ENABLED = import.meta.env.VITE_ENABLE_JAMB === "true";


const queryClient = new QueryClient();

/**
 * Presence + Notifications providers intentionally live at the router root
 * (see App): mounting them per-route tore down and re-subscribed the realtime
 * presence channels and refetched notification state on every navigation.
 */
function ProtectedLayout({ children }: { children: React.ReactNode }) {
  return (
    <PageTransition>
      <AppNotificationBar />
      <BottomNav />
      <div className="pb-16">
        {children}
      </div>
    </PageTransition>
  );
}

function ProtectedChatLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AppNotificationBar />
      {children}
    </>
  );
}

function AppNotificationBar() {
  const navigate = useNavigate();
  const { isJambWorkspace } = useExamProgram();
  return (
    <InAppNotificationBar
      onOpenConversation={(convId) => {
        const prefix = isJambWorkspace ? "/jamb/chat" : "/chat";
        navigate(`${prefix}/${encodeURIComponent(convId)}`);
      }}
      onOpenFriendsTab={() => navigate(isJambWorkspace ? "/jamb/friends" : "/friends")}
    />
  );
}

/**
 * Fresh pushes start at the top like a native screen. Back/forward (POP) is
 * deliberately left alone — the browser restores scroll positions itself for
 * history navigation, so resetting there would fight it.
 */
function ScrollToTop() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== "POP") window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  return null;
}

function AnimatedRoutes() {
  const location = useLocation();
  return (
    <>
      <ScrollToTop />
      <AnimatePresence mode="wait">
        <ErrorBoundary>
        <Suspense fallback={<PageLoader />}>
        <Routes location={location} key={location.pathname}>
        <Route path="/auth" element={<ErrorBoundary><Auth /></ErrorBoundary>} />
        <Route path="/group-invite/:token" element={<ErrorBoundary><GroupInvitePage /></ErrorBoundary>} />
        <Route path="/shared-activity/:token" element={<ErrorBoundary><SharedActivityPage /></ErrorBoundary>} />
        <Route path="/shared-quiz/:token" element={<ErrorBoundary><SharedQuizPage /></ErrorBoundary>} />
        <Route path="/onboarding/program" element={<ErrorBoundary><ExamProgramSelectionPage /></ErrorBoundary>} />
        <Route path="/download" element={<ErrorBoundary><DownloadApp /></ErrorBoundary>} />
        <Route path="/install" element={<ErrorBoundary><InstallPWA /></ErrorBoundary>} />
        <Route 
          path="/" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <Index />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/chat/:conversationId?" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedChatLayout>
                  <Chat />
                </ProtectedChatLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/profile" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <Profile />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route
          path="/whiteboard"
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedChatLayout>
                  <WhiteboardTutorPage />
                </ProtectedChatLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          }
        />
        <Route 
          path="/settings/profile" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <SettingsProfile />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route
          path="/settings/security"
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <SecuritySettings />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route
          path="/onboarding"
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <Onboarding />
              </ErrorBoundary>
            </ProtectedRoute>
          }
        />
        <Route
          path="/friends"
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <FriendsPage />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          }
        />
        <Route
          path="/shared-cbts/create"
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <CreateSharedCbtPage />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          }
        />
        <Route
          path="/shared-cbts"
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <MySharedCbtsPage />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          }
        />
        <Route 
          path="/past-questions" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <StudyPastQuestions />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        {JAMB_ENABLED && (
          <>
            <Route path="/jamb" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambHomePage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/past-questions" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambPastQuestionsPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/study" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambStudyPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/practice/:subject" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambPastQuestionsPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/cbt/setup" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambCbtSetupPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/cbt/:attemptId" element={<ProtectedRoute><ErrorBoundary><JambCbtPage /></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/syllabus" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambSyllabusPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/30-day-syllabus" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><Jamb30DaySyllabusPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/achievements" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambAchievementsPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/stats" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambStatsPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/leaderboard" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambLeaderboardPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/discover" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><DiscoverPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/profile" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><Profile /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/settings/profile" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><SettingsProfile /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/settings/security" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><SecuritySettings /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/onboarding" element={<ProtectedRoute><ErrorBoundary><Onboarding /></ErrorBoundary></ProtectedRoute>} />
            <Route path="/shared-cbts" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><MySharedCbtsPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/shared-cbts" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><MySharedCbtsPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/shared-cbts/create" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><CreateSharedCbtPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/friends" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><FriendsPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/chat/:conversationId?" element={<ProtectedRoute><ErrorBoundary><ProtectedChatLayout><Chat /></ProtectedChatLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/daily-mission" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambDailyMissionPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/daily-mission/:missionId" element={<ProtectedRoute><ErrorBoundary><ProtectedLayout><JambDailyMissionPage /></ProtectedLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/ai" element={<ProtectedRoute><ErrorBoundary><ProtectedChatLayout><JambAITutorPage /></ProtectedChatLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/whiteboard" element={<ProtectedRoute><ErrorBoundary><ProtectedChatLayout><WhiteboardTutorPage /></ProtectedChatLayout></ErrorBoundary></ProtectedRoute>} />
            <Route path="/jamb/admin" element={<AdminRoute><Navigate to="/admin" replace /></AdminRoute>} />
            <Route path="/admin/jamb-questions" element={<AdminRoute><ErrorBoundary><ProtectedLayout><JambAdminQuestionPage /></ProtectedLayout></ErrorBoundary></AdminRoute>} />
          </>
        )}
        <Route 
          path="/leaderboard" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <LeaderboardPage />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/achievements" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <AchievementsPage />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/stats" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <StudyStatsDashboard />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/discover" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <DiscoverPage />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/syllabus" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <SyllabusPage />
                </ProtectedLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/study-chat" 
          element={
            <ProtectedRoute>
              <ErrorBoundary>
                <ProtectedChatLayout>
                  <StudyChatPage />
                </ProtectedChatLayout>
              </ErrorBoundary>
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/admin/codes" 
          element={
            <AdminRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <ActivationCodes />
                </ProtectedLayout>
              </ErrorBoundary>
            </AdminRoute>
          } 
        />
        <Route 
          path="/admin" 
          element={
            <AdminRoute>
              <ErrorBoundary>
                <ProtectedLayout>
                  <AdminDashboard />
                </ProtectedLayout>
              </ErrorBoundary>
            </AdminRoute>
          } 
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      </ErrorBoundary>
      </AnimatePresence>
    </>
  );
}

function PageTransition({ children }: { children: React.ReactNode }) {
  // No exit animation, deliberately: AnimatePresence runs in wait mode, so a
  // fade-out would hold the previous page for its full duration before the
  // next one could mount — a guaranteed stall on every tap. Native screens
  // swap instantly; we only ease the incoming page in, short and subtle, so
  // navigation feels immediate.
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
    >
      {children}
    </motion.div>
  );
}

function ProgramAwareFloatingTutor() {
  const { isJambWorkspace } = useExamProgram();
  const location = useLocation();

  if (isJambWorkspace) {
    if (
      location.pathname === "/jamb/ai" ||
      location.pathname === "/jamb/whiteboard" ||
      location.pathname.startsWith("/jamb/chat") ||
      location.pathname.startsWith("/jamb/cbt/")
    ) return null;

    return (
      <Suspense fallback={null}>
        <JambFloatingAITutor />
      </Suspense>
    );
  }

  // The whiteboard is a full-screen workspace with its own composer; a floating
  // tutor on top of it would fight the board dock for the same corner.
  if (location.pathname.startsWith("/whiteboard")) return null;

  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <FloatingAITutor />
      </Suspense>
    </ErrorBoundary>
  );
}

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>
  );
};

const App = () => {
  // next-themes drives the theme via a class on <html>, which a static meta
  // tag can't follow with media queries alone — keep the browser toolbar
  // painted in the active theme's background so the app reads as one surface.
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    const applyThemeColor = () => {
      const dark = document.documentElement.classList.contains("dark");
      const surfaceColor = dark ? "#14171c" : "#f8f6f2";

      // Keep the browser toolbar and Android status bar visually continuous
      // with the active app theme instead of leaving a near-black strip.
      meta?.setAttribute("content", surfaceColor);

      if (Capacitor.isNativePlatform()) {
        if (Capacitor.getPlatform() === "android") {
          // Android 14 uses a normal status-bar surface; Android 15+ paints
          // this colour behind its enforced transparent system bar.
          void WindowAppearance.setSystemBarSurface({ color: surfaceColor }).catch(() => {
            // The native surface is a visual enhancement, not an app blocker.
          });
        }
        void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {
          // Status-bar styling is optional on platforms without native support.
        });
      }
    };
    applyThemeColor();
    const observer = new MutationObserver(applyThemeColor);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <CaptureProtectionController />
          <AutoCloudBackup />
        <PushNotificationsProvider>
        <ChatUnreadProvider>
          <ProfilePhotoViewerProvider>
            <Toaster />
            <Sonner />
            <SWUpdatePrompt />
            <AppUpdatePrompt />
            <BrowserRouter>
              <InstallPrompt />
              <TelemetryMonitor />
              {/* Router-root providers: presence channels and notification
                  state persist across route changes instead of churning on
                  every navigation (see ProtectedLayout note). */}
              <PresenceProvider>
                <NotificationsProvider>
                  <NativeNotificationBridge />
                  <NativeAuthDeepLinkBridge />
                  <NativeInviteDeepLinkBridge />
                  <NativeSharedActivityDeepLinkBridge />
                  <NativeSharedQuizDeepLinkBridge />
                  <ExamProgramProvider>
                    <AnimatedRoutes />
                    <AdminApiKeyWarningPopup />
                    <ProgramAwareFloatingTutor />
                  </ExamProgramProvider>
                </NotificationsProvider>
              </PresenceProvider>
            </BrowserRouter>
          </ProfilePhotoViewerProvider>
        </ChatUnreadProvider>
        </PushNotificationsProvider>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
