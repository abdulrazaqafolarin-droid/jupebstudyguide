import { useState, useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from "react";
import { Link, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Home, Trophy, MessageSquare, User, Shield, Download,
  X, LogOut, BookOpen, Library, Award,
  Users, TrendingUp, Compass, Sparkles, GraduationCap, PenLine
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useNotificationsContext } from "@/contexts/NotificationsContext";
import { usePushNotificationsContext } from "@/contexts/PushNotificationsContext";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { getWorkspacePath, isJambWorkspacePath, isNavigationPathActive } from "@/lib/exam-program";
import { SUPER_ADMIN_EMAIL } from "@/lib/adminEmail";
import { openCompanion } from "@/lib/companion";
import { UserAvatar } from "@/components/UserAvatar";
import { NotificationCenter } from "@/components/NotificationCenter";
import { ExamWorkspaceSwitcher } from "@/components/ExamWorkspaceSwitcher";

const navLinks = [
  { path: "/", label: "Home", icon: Home },
  { path: "/past-questions", label: "Past Questions", icon: BookOpen },
  { path: "/whiteboard", label: "Whiteboard", icon: PenLine },
  { path: "/chat", label: "Chat", icon: MessageSquare },
  { path: "/friends", label: "Friends", icon: Users },
  { path: "/leaderboard", label: "Leaderboard", icon: Trophy },
  { path: "/achievements", label: "Achievements", icon: Award },
  { path: "/stats", label: "Study Stats", icon: TrendingUp },
  { path: "/syllabus", label: "Syllabus", icon: Library },
  { path: "/study-chat", label: "Study Chat", icon: Sparkles },
  { path: "/discover", label: "Discover", icon: Compass },
  { path: "/profile", label: "Profile", icon: User },
  { path: "/download", label: "Get App", icon: Download },
];

export interface HamburgerMenuHandle {
  open: () => void;
  close: () => void;
}

interface HamburgerMenuProps {
  streakData?: { hasStudiedToday: boolean; currentStreak: number };
}

const HamburgerMenu = forwardRef<HamburgerMenuHandle, HamburgerMenuProps>(({ streakData }, ref) => {
  const { user, signOut } = useAuth();
  const location = useLocation();
  const jambEnabled = import.meta.env.VITE_ENABLE_JAMB === "true";
  const isJambWorkspace = jambEnabled && (location.pathname === "/jamb" || location.pathname.startsWith("/jamb/"));
  const [open, setOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profileName, setProfileName] = useState<string | null>(null);
  const [profileAvatar, setProfileAvatar] = useState<string | null>(null);
  const reduced = useRef(typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  useImperativeHandle(ref, () => ({
    open: () => setOpen(true),
    close: () => setOpen(false),
  }));

  const {
    notifications, unreadCount, markAllRead, markReadExcept, clear: clearNotifications,
    permission, requestPermission,
  } = useNotificationsContext();

  const {
    supported: pushSupported,
    isSubscribed: isPushSubscribed,
    subscribe: subscribePush,
    unsubscribe: unsubscribePush,
  } = usePushNotificationsContext();

  const fetchProfile = useCallback(() => {
    if (!user) { setIsAdmin(false); setProfileName(null); setProfileAvatar(null); return; }
    const emailAdmin = user.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
    supabase.from("profiles").select("is_admin, display_name, avatar_url").eq("user_id", user.id).single().then(({ data }) => {
      if (data) {
        setIsAdmin(data.is_admin || emailAdmin);
        setProfileName(data.display_name);
        setProfileAvatar(data.avatar_url);
      } else {
        setIsAdmin(emailAdmin);
      }
    });
  }, [user]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  // The admin entry is shared across programmes. JAMB-specific question
  // import/review remains available as a tool inside the universal dashboard.
  const workspaceLinks = isJambWorkspace
    ? navLinks
        .map((item) => {
          if (item.path === "/") return { ...item, path: "/jamb" };
          if (item.path === "/past-questions") return { ...item, path: "/jamb/past-questions" };
          if (item.path === "/whiteboard") return { ...item, path: "/jamb/whiteboard" };
          if (item.path === "/syllabus") return { ...item, path: "/jamb/syllabus" };
          if (item.path === "/study-chat") return { ...item, path: "/jamb/ai" };
          if (item.path === "/achievements") return { ...item, path: "/jamb/achievements" };
          if (item.path === "/stats") return { ...item, path: "/jamb/stats" };
          if (item.path === "/leaderboard") return { ...item, path: "/jamb/leaderboard" };
          if (item.path === "/discover") return { ...item, path: "/jamb/discover" };
          if (item.path === "/profile") return { ...item, path: "/jamb/profile" };
          if (item.path === "/friends") return { ...item, path: "/jamb/friends" };
          if (item.path === "/chat") return { ...item, path: "/jamb/chat" };
          return item;
        })
    : navLinks;

  const allLinks = [
    ...workspaceLinks,
    ...(isAdmin
      ? [{
          path: "/admin",
          label: "Admin",
          icon: Shield,
        }]
      : []),
    ...(jambEnabled && !isJambWorkspace
      ? [{ path: "/jamb", label: "JAMB Workspace", icon: GraduationCap }]
      : []),
  ];

  const close = () => setOpen(false);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    if (open) document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [open]);

  const prefersReducedMotion = reduced.current;

  return (
    <>
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.14, ease: "easeOut" }}
              className="fixed inset-0 z-40 bg-black/40"
              onClick={close}
            />

            <motion.nav
              initial={{ x: prefersReducedMotion ? 0 : "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: prefersReducedMotion ? 0 : "-100%" }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: "spring", stiffness: 420, damping: 42, mass: 0.85 }
              }
              style={{
                willChange: prefersReducedMotion ? "auto" : "transform",
                backfaceVisibility: "hidden",
              }}
              className={cn(
                "fixed top-0 left-0 z-50 h-full w-72 max-w-[85vw]",
                "bg-card border-r border-border",
                "flex flex-col shadow-2xl"
              )}
            >
              <div className="flex flex-col h-full">
                <div className="flex items-center justify-between px-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3 border-b border-border shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      url={profileAvatar}
                      name={profileName ?? user?.email}
                      className="w-9 h-9 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">
                        {profileName || user?.email?.split("@")[0] || "User"}
                      </p>
                      <p className="text-[10px] text-muted-foreground truncate">
                        {user?.email}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <NotificationCenter
                      notifications={notifications}
                      unreadCount={unreadCount}
                      onMarkAllRead={markAllRead}
                      onMarkReadExcept={markReadExcept}
                      onClear={clearNotifications}
                      permission={permission}
                      onRequestPermission={requestPermission}
                      pushSupported={pushSupported}
                      isPushSubscribed={isPushSubscribed}
                      onTogglePush={isPushSubscribed ? unsubscribePush : subscribePush}
                    />
                    <button
                      onClick={close}
                      className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
                      aria-label="Close menu"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 py-2 overflow-y-auto overscroll-contain">
                  {jambEnabled && <div className="px-3 pb-2"><ExamWorkspaceSwitcher /></div>}
                  <button
                    type="button"
                    onClick={() => { close(); openCompanion(); }}
                    className="mx-2 mb-1 flex w-[calc(100%-1rem)] items-center gap-3 rounded-lg border border-primary/20 bg-primary/[0.06] px-3 py-2.5 text-left transition-colors hover:bg-primary/[0.1] active:scale-[0.98]"
                  >
                    <Sparkles className="h-5 w-5 shrink-0 text-primary" />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-primary">Ask Kito</span>
                      <span className="block text-[10px] text-muted-foreground">Your study companion</span>
                    </span>
                  </button>
                  {allLinks.map(({ path, label, icon: Icon }) => {
                    const isActive = isNavigationPathActive(location.pathname, path);
                    return (
                      <div key={path}>
                        <Link
                          to={path}
                          onClick={close}
                          className={cn(
                            "flex items-center gap-3 mx-2 px-3 py-2.5 rounded-lg transition-[color,background-color,transform] duration-150 active:scale-[0.98]",
                            isActive
                              ? "bg-primary/10 text-primary font-medium"
                              : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                          )}
                        >
                          <Icon className="w-5 h-5 shrink-0" strokeWidth={isActive ? 2.5 : 2} />
                          <span className="text-sm">{label}</span>
                          {isActive && (
                            <span className="ml-auto w-1.5 h-1.5 rounded-full bg-primary" />
                          )}
                        </Link>
                      </div>
                    );
                  })}
                </div>

                <div className="border-t border-border px-4 py-3 shrink-0">
                  <button
                    onClick={() => { close(); signOut(); }}
                    className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                  >
                    <LogOut className="w-5 h-5 shrink-0" />
                    <span className="text-sm">Sign out</span>
                  </button>
                </div>
              </div>
            </motion.nav>
          </>
        )}
      </AnimatePresence>
    </>
  );
});

export default HamburgerMenu;
