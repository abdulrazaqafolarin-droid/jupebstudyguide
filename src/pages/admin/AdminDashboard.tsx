import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Activity, ArrowDownToLine, ArrowLeft, ArrowUpRight, AudioLines, BarChart3,
  BookOpen, CheckCircle2, ClipboardCopy, Crown, KeyRound, LayoutDashboard,
  Loader2, LogOut, RefreshCw, ShieldCheck, Sparkles, Users, UserCheck,
  TrendingUp, WalletCards, X
} from "lucide-react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie,
  PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis
} from "recharts";
import { format } from "date-fns";
import { useAuth } from "@/contexts/AuthContext";
import { useActivation, useAdminCodes, type ActivationCodeResult } from "@/hooks/useActivation";
import type { ExamProgramId } from "@/lib/exam-program";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import AIKeyVault from "@/components/admin/AIKeyVault";
import FishAudioStudio from "@/components/admin/FishAudioStudio";
import CaptureProtectionControl from "@/components/admin/CaptureProtectionControl";
import { LocalDataBackup } from "@/components/profile/LocalDataBackup";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type ProgrammeMetric = {
  program_id: ExamProgramId;
  total_users: number;
  activated_users: number;
  trial_users: number;
  expired_users: number;
  inactive_users: number;
  total_codes: number;
  used_codes: number;
  available_codes: number;
  conversion_rate: number;
};

type GrowthPoint = {
  date: string;
  count: number;
  jupeb_count: number;
  jamb_count: number;
};

type PlanPoint = {
  program_id: ExamProgramId;
  name: string;
  value: number;
};

type DashboardStats = {
  total_users: number;
  activated_users: number;
  trial_users: number;
  expired_users: number;
  inactive_users: number;
  total_codes: number;
  used_codes: number;
  available_codes: number;
  conversion_rate: number;
  recent_signups: GrowthPoint[];
  plan_distribution: PlanPoint[];
  programs: ProgrammeMetric[];
};

type DashboardSection = "overview" | "apikey" | "voice" | "recovery" | "security";
type ProgrammeScope = "all" | ExamProgramId;

function sectionFromSearch(search: string): DashboardSection | null {
  const value = new URLSearchParams(search).get("section");
  return value === "overview" || value === "apikey" || value === "voice" || value === "recovery" || value === "security"
    ? value
    : null;
}

const EMPTY_STATS: DashboardStats = {
  total_users: 0,
  activated_users: 0,
  trial_users: 0,
  expired_users: 0,
  inactive_users: 0,
  total_codes: 0,
  used_codes: 0,
  available_codes: 0,
  conversion_rate: 0,
  recent_signups: [],
  plan_distribution: [],
  programs: [],
};

const PROGRAMME_META: Record<ExamProgramId, { name: string; short: string; color: string }> = {
  jupeb: { name: "JUPEB", short: "JUPEB", color: "#8b5cf6" },
  jamb: { name: "JAMB / UTME", short: "JAMB", color: "#06b6d4" },
};

const PLAN_COLORS = ["#8b5cf6", "#06b6d4", "#10b981", "#f59e0b", "#f97316", "#64748b"];
const CHART_TOOLTIP_STYLE = {
  background: "hsl(var(--card))",
  border: "1px solid hsl(var(--border))",
  borderRadius: "14px",
  boxShadow: "0 12px 32px rgba(0,0,0,.12)",
  fontSize: "12px",
};

function number(value: number | undefined) {
  return (value ?? 0).toLocaleString();
}

function StatCard({
  label,
  value,
  note,
  icon: Icon,
  tone,
  delay,
}: {
  label: string;
  value: string;
  note: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: "violet" | "green" | "cyan" | "amber";
  delay: number;
}) {
  const tones = {
    violet: "border-violet-500/20 from-violet-500/10 via-card to-card text-violet-500",
    green: "border-emerald-500/20 from-emerald-500/10 via-card to-card text-emerald-500",
    cyan: "border-cyan-500/20 from-cyan-500/10 via-card to-card text-cyan-500",
    amber: "border-amber-500/20 from-amber-500/10 via-card to-card text-amber-500",
  };
  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ delay, duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -4, transition: { type: "spring", stiffness: 360, damping: 24 } }}
      className="min-w-0"
    >
      <Card className={cn("relative isolate overflow-hidden rounded-2xl border bg-gradient-to-br shadow-sm", tones[tone].split(" ").slice(0, 3).join(" "))}>
        <div className={cn("pointer-events-none absolute -right-7 -top-9 h-28 w-28 rounded-full blur-3xl opacity-30", tones[tone].includes("violet") ? "bg-violet-500" : tones[tone].includes("green") ? "bg-emerald-500" : tones[tone].includes("cyan") ? "bg-cyan-500" : "bg-amber-500")} />
        <CardContent className="relative flex items-start justify-between gap-3 p-4 sm:p-5">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground sm:text-[11px]">{label}</p>
            <p className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl tabular-nums">{value}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">{note}</p>
          </div>
          <div className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-background/80 ring-1 ring-border/60", tones[tone].split(" ")[4])}>
            <Icon className="h-5 w-5" />
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

function SectionTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "relative flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors sm:px-4 sm:text-sm",
        active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
      )}
    >
      {active && (
        <motion.span
          layoutId="admin-section-tab"
          className="absolute inset-0 rounded-xl bg-background shadow-sm ring-1 ring-border/70"
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
        />
      )}
      <span className="relative z-10">{children}</span>
    </button>
  );
}

export default function AdminDashboard() {
  const { user, signOut } = useAuth();
  const { status } = useActivation("jupeb");
  const { codes, loading: codesLoading, generateCodes, listCodes } = useAdminCodes();
  const navigate = useNavigate();
  const location = useLocation();

  const [section, setSection] = useState<DashboardSection>(() => sectionFromSearch(location.search) ?? "overview");
  const [scope, setScope] = useState<ProgrammeScope>("all");
  const [stats, setStats] = useState<DashboardStats>(EMPTY_STATS);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [count, setCount] = useState(5);
  const [durationDays, setDurationDays] = useState("7");
  const [programId, setProgramId] = useState<ExamProgramId>("jupeb");
  const [generating, setGenerating] = useState(false);
  const [generatedCodes, setGeneratedCodes] = useState<ActivationCodeResult[]>([]);
  const [codeSearch, setCodeSearch] = useState("");

  const loadStats = useCallback(async (showLoader = true) => {
    if (showLoader) setStatsLoading(true);
    setStatsError(null);
    const { data, error } = await supabase.rpc("get_multi_program_admin_dashboard_stats");

    if (error) {
      console.error("Failed to load multi-program admin stats:", error);
      setStatsError(error.message);
      if (showLoader) toast.error("Could not load admin analytics. Please refresh.");
      if (showLoader) setStatsLoading(false);
      return;
    }

    const raw = (data ?? {}) as unknown as Partial<DashboardStats>;
    setStats({
      ...EMPTY_STATS,
      ...raw,
      recent_signups: Array.isArray(raw.recent_signups) ? raw.recent_signups : [],
      plan_distribution: Array.isArray(raw.plan_distribution) ? raw.plan_distribution : [],
      programs: Array.isArray(raw.programs) ? raw.programs : [],
    });
    setLastUpdated(new Date());
    if (showLoader) setStatsLoading(false);
  }, []);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadStats(false), listCodes()]);
    setRefreshing(false);
    toast.success("Admin data refreshed");
  }, [loadStats, listCodes]);

  useEffect(() => {
    void loadStats();
    void listCodes();
    const interval = window.setInterval(() => {
      void loadStats(false);
      void listCodes();
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [loadStats, listCodes]);

  useEffect(() => {
    const requested = sectionFromSearch(location.search);
    if (requested) setSection(requested);
  }, [location.search]);

  const handleSignOut = useCallback(async () => {
    await signOut();
    navigate("/auth", { replace: true });
  }, [signOut, navigate]);

  const handleGenerate = async () => {
    setGenerating(true);
    const result = await generateCodes(count, Number(durationDays), programId);
    setGenerating(false);
    if (result.success && result.codes) {
      setGeneratedCodes(result.codes);
      toast.success(`Generated ${result.codes.length} ${PROGRAMME_META[programId].name} codes`);
      await Promise.all([listCodes(), loadStats(false)]);
    } else {
      toast.error(result.error || "Failed to generate activation codes");
    }
  };

  const selectedProgramme = scope === "all"
    ? null
    : stats.programs.find((programme) => programme.program_id === scope) ?? null;

  const visibleMetrics = selectedProgramme ?? {
    total_users: stats.total_users,
    activated_users: stats.activated_users,
    trial_users: stats.trial_users,
    expired_users: stats.expired_users,
    inactive_users: stats.inactive_users,
    total_codes: stats.total_codes,
    used_codes: stats.used_codes,
    available_codes: stats.available_codes,
    conversion_rate: stats.conversion_rate,
  };

  const growth = useMemo(() => stats.recent_signups.map((item) => ({
    ...item,
    label: format(new Date(item.date + "T00:00:00"), "MMM d"),
    selected_count: scope === "jupeb"
      ? item.jupeb_count
      : scope === "jamb"
        ? item.jamb_count
        : item.count,
  })), [stats.recent_signups, scope]);

  const visiblePlans = useMemo(
    () => stats.plan_distribution.filter((item) => scope === "all" || item.program_id === scope),
    [stats.plan_distribution, scope]
  );

  const visibleProgrammes = scope === "all"
    ? stats.programs
    : stats.programs.filter((programme) => programme.program_id === scope);

  const filteredCodes = useMemo(() => {
    const query = codeSearch.trim().toLowerCase();
    return codes.filter((code) => {
      const programmeMatches = scope === "all" || code.exam_program_id === scope;
      const searchMatches = !query
        || code.code.toLowerCase().includes(query)
        || (code.used_by_profile?.display_name ?? "").toLowerCase().includes(query);
      return programmeMatches && searchMatches;
    });
  }, [codes, scope, codeSearch]);

  const copyGenerated = async () => {
    const text = generatedCodes.map((item) =>
      `${item.code}\t${item.exam_program_id}\t${item.duration_days ?? ""} days`
    ).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Generated codes copied");
    } catch {
      toast.error("Clipboard access was blocked");
    }
  };

  const exportCodes = () => {
    const columns = ["Code", "Programme", "Duration (days)", "Status", "Used By", "Created At"];
    const rows = filteredCodes.map((item) => [
      item.code,
      PROGRAMME_META[item.exam_program_id].name,
      item.duration_days ?? "",
      item.is_used ? "Used" : "Available",
      item.used_by_profile?.display_name ?? "",
      item.created_at,
    ]);
    const escapeCsv = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
    const csv = [columns, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `rutex-activation-codes-${scope}-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success("Activation code CSV exported");
  };

  if (status.checking || statsLoading && !lastUpdated) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <div className="relative grid h-14 w-14 place-items-center rounded-2xl border border-primary/20 bg-primary/5">
            <ShieldCheck className="h-7 w-7 text-primary" />
            <span className="absolute inset-0 animate-ping rounded-2xl border border-primary/20" />
          </div>
          <p className="text-sm font-medium">Opening universal admin…</p>
        </div>
      </div>
    );
  }

  if (!status.is_admin) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md rounded-3xl border-destructive/20">
          <CardContent className="p-8 text-center">
            <ShieldCheck className="mx-auto mb-4 h-12 w-12 text-destructive" />
            <h2 className="text-xl font-bold">Admin access required</h2>
            <p className="mt-2 text-sm text-muted-foreground">This workspace is reserved for authorised administrators.</p>
            <Button className="mt-5" onClick={() => navigate("/")}>Return to workspace</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-background pb-24">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-primary/[0.08] via-primary/[0.025] to-transparent" />
      <div className="pointer-events-none absolute -right-24 top-16 h-64 w-64 rounded-full bg-cyan-500/[0.06] blur-3xl" />
      <header className="sticky top-0 z-30 border-b border-border/70 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/")}
              aria-label="Back to workspace"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-border/70 bg-card/70 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <div className="grid h-7 w-7 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <h1 className="truncate text-sm font-bold tracking-tight sm:text-base">Rutex Admin</h1>
                <span className="hidden rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-600 sm:inline-flex">
                  Universal
                </span>
              </div>
              <p className="hidden text-[10px] text-muted-foreground sm:block">JUPEB + JAMB · Multi-programme control centre</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={refreshAll} disabled={refreshing} className="h-9 gap-2 rounded-xl px-3">
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
            <span className="hidden max-w-44 truncate text-xs text-muted-foreground lg:block">{user?.email}</span>
            <Button variant="outline" size="sm" onClick={handleSignOut} className="h-9 rounded-xl px-3">
              <LogOut className="mr-1.5 h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="relative mx-auto max-w-7xl space-y-6 px-4 py-6 sm:space-y-8 sm:px-6 sm:py-8">
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="relative overflow-hidden rounded-[26px] border border-border/70 bg-card p-5 shadow-sm sm:p-7"
        >
          <div className="pointer-events-none absolute -right-8 -top-20 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />
          <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
            <div className="max-w-2xl">
              <div className="mb-3 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                Multi-programme overview
              </div>
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">One view. Both programmes.</h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
                Monitor learners, activation performance, code conversion and subscription mix across JUPEB and JAMB from one admin workspace.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="outline" className="h-10 rounded-xl">
                <Link to="/admin/codes"><KeyRound className="mr-2 h-4 w-4" />Codes & assignments</Link>
              </Button>
              <Button asChild className="h-10 rounded-xl shadow-sm">
                <Link to="/admin/jamb-questions"><BookOpen className="mr-2 h-4 w-4" />JAMB question manager<ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Link>
              </Button>
            </div>
          </div>
          <div className="relative mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
            <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-border/70 bg-muted/50 p-1">
              {([
                ["all", "All programmes"],
                ["jupeb", "JUPEB"],
                ["jamb", "JAMB / UTME"],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  onClick={() => setScope(value)}
                  className={cn(
                    "relative rounded-xl px-3 py-2 text-xs font-semibold transition-colors sm:px-4",
                    scope === value ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {scope === value && (
                    <motion.span
                      layoutId="admin-programme-scope"
                      className="absolute inset-0 rounded-xl bg-background shadow-sm ring-1 ring-border/70"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    />
                  )}
                  <span className="relative z-10">{label}</span>
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500/60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              Auto-refreshes every 30 seconds
              {lastUpdated && <span className="hidden sm:inline">· Updated {format(lastUpdated, "h:mm:ss a")}</span>}
            </div>
          </div>
        </motion.section>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-border/70 bg-muted/60 p-1">
            <SectionTab active={section === "overview"} onClick={() => setSection("overview")}>
              <span className="flex items-center gap-2"><LayoutDashboard className="h-4 w-4" />Overview</span>
            </SectionTab>
            <SectionTab active={section === "voice"} onClick={() => setSection("voice")}>
              <span className="flex items-center gap-2"><AudioLines className="h-4 w-4" />Voice studio</span>
            </SectionTab>
            <SectionTab active={section === "apikey"} onClick={() => setSection("apikey")}>
              <span className="flex items-center gap-2"><KeyRound className="h-4 w-4" />API vault</span>
            </SectionTab>
            <SectionTab active={section === "recovery"} onClick={() => setSection("recovery")}>
              <span className="flex items-center gap-2"><ArrowDownToLine className="h-4 w-4" />Recovery</span>
            </SectionTab>
            <SectionTab active={section === "security"} onClick={() => setSection("security")}>
              <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" />Security</span>
            </SectionTab>
          </div>
          {statsError && section === "overview" && (
            <Button variant="outline" size="sm" onClick={() => void loadStats()} className="rounded-xl">
              <RefreshCw className="mr-2 h-3.5 w-3.5" />Retry analytics
            </Button>
          )}
        </div>

        {section === "voice" ? (
          <FishAudioStudio />
        ) : section === "apikey" ? (
          <AIKeyVault />
        ) : section === "recovery" ? (
          <LocalDataBackup />
        ) : section === "security" ? (
          <CaptureProtectionControl />
        ) : (
          <>
            {statsError && (
              <div className="rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                Analytics could not be refreshed: {statsError}
              </div>
            )}

            <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <StatCard
                label="Total users"
                value={number(visibleMetrics.total_users)}
                note={scope === "all" ? "Unique learner accounts" : `${PROGRAMME_META[scope].name} learners`}
                icon={Users}
                tone="violet"
                delay={0.02}
              />
              <StatCard
                label="Activated"
                value={number(visibleMetrics.activated_users)}
                note={`${visibleMetrics.total_users > 0 ? ((visibleMetrics.activated_users / visibleMetrics.total_users) * 100).toFixed(1) : "0.0"}% of learners · active paid access`}
                icon={UserCheck}
                tone="green"
                delay={0.09}
              />
              <StatCard
                label="Codes generated"
                value={number(visibleMetrics.total_codes)}
                note={`${number(visibleMetrics.available_codes)} currently available`}
                icon={KeyRound}
                tone="cyan"
                delay={0.16}
              />
              <StatCard
                label="Code conversion"
                value={`${Number(visibleMetrics.conversion_rate ?? 0).toFixed(1)}%`}
                note={`${number(visibleMetrics.used_codes)} of ${number(visibleMetrics.total_codes)} codes redeemed`}
                icon={Activity}
                tone="amber"
                delay={0.23}
              />
            </section>

            <section className="grid grid-cols-1 gap-4 xl:grid-cols-[1.35fr_1fr]">
              <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.24 }}>
                <Card className="h-full overflow-hidden rounded-2xl border-border/70 shadow-sm">
                  <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base"><TrendingUp className="h-4 w-4 text-primary" />User growth</CardTitle>
                      <CardDescription className="mt-1">Daily account registrations · last 30 days</CardDescription>
                    </div>
                    <span className="rounded-xl bg-primary/10 p-2 text-primary"><BarChart3 className="h-4 w-4" /></span>
                  </CardHeader>
                  <CardContent className="pt-3">
                    {statsLoading ? (
                      <div className="flex h-[250px] items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
                    ) : (
                      <ResponsiveContainer width="100%" height={250}>
                        <AreaChart data={growth} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                          <defs>
                            <linearGradient id="adminGrowthJupeb" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor={PROGRAMME_META.jupeb.color} stopOpacity={0.30} />
                              <stop offset="95%" stopColor={PROGRAMME_META.jupeb.color} stopOpacity={0.01} />
                            </linearGradient>
                            <linearGradient id="adminGrowthJamb" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor={PROGRAMME_META.jamb.color} stopOpacity={0.25} />
                              <stop offset="95%" stopColor={PROGRAMME_META.jamb.color} stopOpacity={0.01} />
                            </linearGradient>
                            <linearGradient id="adminGrowthAll" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.25} />
                              <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.01} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 5" stroke="hsl(var(--border))" vertical={false} />
                          <XAxis dataKey="label" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} minTickGap={24} />
                          <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} allowDecimals={false} />
                          <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                          {scope === "all" ? (
                            <>
                              <Area type="monotone" dataKey="jupeb_count" name="JUPEB" stroke={PROGRAMME_META.jupeb.color} strokeWidth={2.5} fill="url(#adminGrowthJupeb)" activeDot={{ r: 4 }} />
                              <Area type="monotone" dataKey="jamb_count" name="JAMB / UTME" stroke={PROGRAMME_META.jamb.color} strokeWidth={2.5} fill="url(#adminGrowthJamb)" activeDot={{ r: 4 }} />
                            </>
                          ) : (
                            <Area
                              type="monotone"
                              dataKey="selected_count"
                              name={PROGRAMME_META[scope].name}
                              stroke={PROGRAMME_META[scope].color}
                              strokeWidth={2.7}
                              fill={scope === "jupeb" ? "url(#adminGrowthJupeb)" : "url(#adminGrowthJamb)"}
                              activeDot={{ r: 4 }}
                            />
                          )}
                        </AreaChart>
                      </ResponsiveContainer>
                    )}
                  </CardContent>
                </Card>
              </motion.div>

              <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.32 }}>
                <Card className="h-full overflow-hidden rounded-2xl border-border/70 shadow-sm">
                  <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-1">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base"><WalletCards className="h-4 w-4 text-primary" />Plan distribution</CardTitle>
                      <CardDescription className="mt-1">Generated code terms by programme</CardDescription>
                    </div>
                    <Crown className="h-5 w-5 text-muted-foreground/40" />
                  </CardHeader>
                  <CardContent className="pt-2">
                    {visiblePlans.length === 0 ? (
                      <div className="flex h-[250px] flex-col items-center justify-center text-center">
                        <WalletCards className="mb-2 h-8 w-8 text-muted-foreground/30" />
                        <p className="text-sm font-medium">No plan data yet</p>
                        <p className="mt-1 text-xs text-muted-foreground">Generated plans will appear here.</p>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-3 sm:flex-row">
                        <div className="h-[205px] w-full min-w-0 sm:w-[58%]">
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie data={visiblePlans} dataKey="value" nameKey="name" innerRadius={55} outerRadius={86} paddingAngle={3} stroke="hsl(var(--card))" strokeWidth={3}>
                                {visiblePlans.map((plan, index) => <Cell key={plan.program_id + plan.name} fill={plan.program_id === "jamb" ? PLAN_COLORS[(index + 1) % PLAN_COLORS.length] : PLAN_COLORS[index % PLAN_COLORS.length]} />)}
                              </Pie>
                              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            </PieChart>
                          </ResponsiveContainer>
                        </div>
                        <div className="grid w-full grid-cols-2 gap-x-3 gap-y-2 sm:flex-1 sm:grid-cols-1">
                          {visiblePlans.map((plan, index) => {
                            const total = visiblePlans.reduce((sum, item) => sum + item.value, 0);
                            const color = plan.program_id === "jamb" ? PLAN_COLORS[(index + 1) % PLAN_COLORS.length] : PLAN_COLORS[index % PLAN_COLORS.length];
                            return (
                              <div key={plan.program_id + plan.name} className="min-w-0">
                                <div className="flex items-center gap-2 text-xs">
                                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                                  <span className="truncate text-muted-foreground">{plan.name}</span>
                                  <span className="ml-auto font-semibold tabular-nums">{total ? Math.round((plan.value / total) * 100) : 0}%</span>
                                </div>
                                <p className="pl-[18px] text-[10px] text-muted-foreground">{PROGRAMME_META[plan.program_id].short} · {number(plan.value)} codes</p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </motion.div>
            </section>

            <section className="grid grid-cols-1 gap-4 xl:grid-cols-[1.35fr_1fr]">
              <Card className="overflow-hidden rounded-2xl border-border/70 shadow-sm">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base"><Activity className="h-4 w-4 text-primary" />Activation overview</CardTitle>
                  <CardDescription>Live programme access status, separated by learner entitlement</CardDescription>
                </CardHeader>
                <CardContent className="pt-2">
                  <div className="mb-4 flex flex-wrap gap-3 text-[10px] text-muted-foreground">
                    <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-emerald-500" />Activated</span>
                    <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-cyan-500" />Trial</span>
                    <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-amber-500" />Expired</span>
                    <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-muted-foreground/30" />Inactive</span>
                  </div>
                  <ResponsiveContainer width="100%" height={225}>
                    <BarChart
                      data={visibleProgrammes.map((programme) => ({
                        name: PROGRAMME_META[programme.program_id].short,
                        activated: programme.activated_users,
                        trial: programme.trial_users,
                        expired: programme.expired_users,
                        inactive: programme.inactive_users,
                      }))}
                      margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 5" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} allowDecimals={false} />
                      <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                      <Legend wrapperStyle={{ fontSize: 10 }} />
                      <Bar dataKey="activated" name="Activated" stackId="access" fill="#10b981" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="trial" name="Trial" stackId="access" fill="#06b6d4" />
                      <Bar dataKey="expired" name="Expired" stackId="access" fill="#f59e0b" />
                      <Bar dataKey="inactive" name="Inactive" stackId="access" fill="#94a3b8" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card className="rounded-2xl border-border/70 shadow-sm">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4 text-primary" />Programme health</CardTitle>
                  <CardDescription>Activation rate and access mix for each programme</CardDescription>
                </CardHeader>
                <CardContent className="space-y-5 pt-3">
                  {visibleProgrammes.map((programme, index) => {
                    const meta = PROGRAMME_META[programme.program_id];
                    const rate = programme.total_users > 0 ? Math.min(100, (programme.activated_users / programme.total_users) * 100) : 0;
                    return (
                      <motion.div
                        key={programme.program_id}
                        initial={{ opacity: 0, x: 12 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: 0.12 + index * 0.08 }}
                        className="space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: meta.color }} />
                            <span className="text-sm font-semibold">{meta.name}</span>
                          </div>
                          <span className="text-xs font-bold tabular-nums">{rate.toFixed(1)}%</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${rate}%` }}
                            transition={{ duration: 0.9, delay: 0.18 + index * 0.08, ease: "easeOut" }}
                            className="h-full rounded-full"
                            style={{ backgroundColor: meta.color }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
                          <span>{number(programme.activated_users)} activated / {number(programme.total_users)} learners</span>
                          <span>{number(programme.trial_users)} trial · {number(programme.expired_users)} expired</span>
                        </div>
                      </motion.div>
                    );
                  })}
                  {visibleProgrammes.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Programme metrics are not available.</p>}
                  <div className="grid grid-cols-2 gap-2 border-t border-border/60 pt-4">
                    <div className="rounded-xl bg-muted/50 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Codes redeemed</p>
                      <p className="mt-1 text-lg font-bold tabular-nums">{number(visibleMetrics.used_codes)}</p>
                    </div>
                    <div className="rounded-xl bg-muted/50 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Codes available</p>
                      <p className="mt-1 text-lg font-bold tabular-nums">{number(visibleMetrics.available_codes)}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </section>

            <section className="grid grid-cols-1 gap-4 xl:grid-cols-[0.9fr_1.1fr]">
              <Card className="overflow-hidden rounded-2xl border-primary/20 shadow-sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><KeyRound className="h-4 w-4 text-primary" />Generate activation codes</CardTitle>
                  <CardDescription>Create programme-specific access codes from the universal admin page.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <p className="mb-2 text-xs font-semibold text-muted-foreground">Quantity</p>
                    <div className="flex flex-wrap gap-1.5">
                      {[1, 5, 10, 25, 50, 100].map((value) => (
                        <button
                          key={value}
                          onClick={() => setCount(value)}
                          className={cn(
                            "rounded-lg border px-3 py-2 text-xs font-semibold transition-all",
                            count === value ? "border-primary bg-primary/10 text-primary shadow-sm" : "border-border bg-background text-muted-foreground hover:border-primary/40"
                          )}
                        >
                          {value}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1.5">
                      <span className="block text-xs font-semibold text-muted-foreground">Programme</span>
                      <select value={programId} onChange={(event) => setProgramId(event.target.value as ExamProgramId)} className="h-10 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/20">
                        <option value="jupeb">JUPEB</option>
                        <option value="jamb">JAMB / UTME</option>
                      </select>
                    </label>
                    <label className="space-y-1.5">
                      <span className="block text-xs font-semibold text-muted-foreground">Subscription term</span>
                      <select value={durationDays} onChange={(event) => setDurationDays(event.target.value)} className="h-10 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/20">
                        <option value="7">7 days</option>
                        <option value="30">30 days</option>
                        <option value="90">90 days</option>
                      </select>
                    </label>
                  </div>
                  <Button onClick={() => void handleGenerate()} disabled={generating} className="h-11 w-full rounded-xl">
                    {generating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <KeyRound className="mr-2 h-4 w-4" />}
                    {generating ? "Generating codes…" : `Generate ${count} ${PROGRAMME_META[programId].name} codes`}
                  </Button>
                  {generatedCodes.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      className="space-y-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600"><CheckCircle2 className="h-4 w-4" />{generatedCodes.length} codes generated</p>
                        <div className="flex items-center gap-1">
                          <Button variant="ghost" size="sm" onClick={() => void copyGenerated()} className="h-8 rounded-lg px-2 text-xs"><ClipboardCopy className="mr-1.5 h-3.5 w-3.5" />Copy all</Button>
                          <Button variant="ghost" size="icon" onClick={() => setGeneratedCodes([])} aria-label="Clear generated codes" className="h-8 w-8 rounded-lg"><X className="h-3.5 w-3.5" /></Button>
                        </div>
                      </div>
                      <div className="max-h-40 space-y-1 overflow-y-auto">
                        {generatedCodes.map((item) => (
                          <div key={item.code} className="flex items-center justify-between gap-2 rounded-lg bg-background/80 px-2.5 py-2">
                            <code className="font-mono text-xs tracking-wider text-foreground">{item.code}</code>
                            <button
                              type="button"
                              onClick={() => navigator.clipboard.writeText(item.code).then(() => toast.success("Code copied")).catch(() => toast.error("Clipboard unavailable"))}
                              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                              aria-label={"Copy code " + item.code}
                            >
                              <ClipboardCopy className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </motion.div>
                  )}
                  <Button asChild variant="outline" className="h-10 w-full rounded-xl">
                    <Link to="/admin/codes">Open full code and subscription manager<ArrowUpRight className="ml-2 h-3.5 w-3.5" /></Link>
                  </Button>
                </CardContent>
              </Card>

              <Card className="overflow-hidden rounded-2xl border-border/70 shadow-sm">
                <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base"><KeyRound className="h-4 w-4 text-primary" />Recent activation codes</CardTitle>
                    <CardDescription className="mt-1">Latest codes currently loaded for this view · up to 200</CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={codeSearch}
                      onChange={(event) => setCodeSearch(event.target.value)}
                      placeholder="Search code or user"
                      className="h-9 min-w-0 rounded-xl border border-border bg-background px-3 text-xs outline-none focus:ring-2 focus:ring-primary/20 sm:w-44"
                    />
                    <Button variant="outline" size="sm" onClick={exportCodes} disabled={filteredCodes.length === 0} className="h-9 rounded-xl">
                      <ArrowDownToLine className="mr-1.5 h-3.5 w-3.5" />CSV
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  {codesLoading ? (
                    <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
                  ) : filteredCodes.length === 0 ? (
                    <div className="flex h-40 flex-col items-center justify-center text-center">
                      <KeyRound className="mb-2 h-7 w-7 text-muted-foreground/30" />
                      <p className="text-sm font-medium">No matching codes</p>
                      <p className="mt-1 text-xs text-muted-foreground">Try another programme or search term.</p>
                    </div>
                  ) : (
                    <div className="max-h-[390px] overflow-auto">
                      <table className="w-full min-w-[520px] text-left text-xs">
                        <thead className="sticky top-0 z-10 bg-muted/90 text-[10px] uppercase tracking-wider text-muted-foreground backdrop-blur">
                          <tr>
                            <th className="px-3 py-3 font-semibold">Programme / code</th>
                            <th className="px-3 py-3 font-semibold">Term</th>
                            <th className="px-3 py-3 font-semibold">Status</th>
                            <th className="px-3 py-3 font-semibold">Used by</th>
                            <th className="px-3 py-3 font-semibold">Created</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredCodes.map((item) => (
                            <tr key={item.id || item.code} className="border-t border-border/50 transition-colors hover:bg-muted/30">
                              <td className="px-3 py-3">
                                <div className="mb-1 text-[9px] font-bold uppercase tracking-wider text-muted-foreground">{PROGRAMME_META[item.exam_program_id].short}</div>
                                <code className="rounded-md bg-muted px-1.5 py-1 font-mono tracking-wide">{item.code}</code>
                              </td>
                              <td className="px-3 py-3 text-muted-foreground">{item.duration_days ? `${item.duration_days} days` : item.plan_type}</td>
                              <td className="px-3 py-3">
                                {item.is_used
                                  ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-600"><CheckCircle2 className="h-3 w-3" />Redeemed</span>
                                  : <span className="rounded-full bg-muted px-2 py-1 text-[10px] font-semibold text-muted-foreground">Available</span>}
                              </td>
                              <td className="max-w-28 truncate px-3 py-3 text-muted-foreground">{item.used_by_profile?.display_name || "—"}</td>
                              <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{format(new Date(item.created_at), "MMM d, yyyy")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="mt-3 flex items-center justify-between border-t border-border/50 pt-3 text-[10px] text-muted-foreground">
                    <span>Showing {number(filteredCodes.length)} of up to {number(codes.length)} loaded codes</span>
                    <span>{number(visibleMetrics.total_codes)} total in database</span>
                  </div>
                </CardContent>
              </Card>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
