import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle,
  Download,
  Loader2,
  Monitor,
  Shield,
  ShieldCheck,
  Smartphone,
  Users,
  Zap,
} from "lucide-react";
import { SubscriptionPlans } from "@/components/subscription/SubscriptionPlans";
import { InAppBrowserNotice } from "@/components/InAppBrowserNotice";
import {
  fetchLatestRelease,
  getInstalledVersion,
  isNewer,
  type ReleaseInfo,
} from "@/lib/app-updater";
import {
  buildGroupInviteAppUrl,
  buildGroupInviteDownloadPath,
  buildGroupInvitePath,
  GROUP_INVITE_PUBLIC_HOST,
  normalizeGroupInviteProgram,
  normalizeGroupInviteToken,
} from "@/lib/group-invite";
import { detectWebPlatform, isInAppBrowser, type WebPlatform } from "@/lib/browser-environment";
import { writeClipboardText } from "@/lib/clipboard";
import { toast } from "sonner";

// The public download page always points at the successor release channel.
// Native builds receive the same values through Vite env at build time.
const DOWNLOAD_RELEASE_BASE_URL = (
  import.meta.env.VITE_ANDROID_RELEASE_BASE_URL ||
  "https://gzyczowqqywesqhqqpdi.supabase.co/storage/v1/object/public/app-releases/rutex-master-next"
).replace(/\/+$/, "");
const DOWNLOAD_APK_FILE_NAME =
  import.meta.env.VITE_ANDROID_RELEASE_APK_NAME || "rutex-master-next.apk";
const APP_URL = (
  import.meta.env.VITE_APP_URL || `https://${GROUP_INVITE_PUBLIC_HOST}`
).replace(/\/+$/, "");
// Matches android/variables.gradle minSdkVersion = 24 (Android 7.0).
const APK_INFO = "Latest build • ~10 MB • Android 7.0+";
const RELEASE_REFRESH_MS = 5 * 60 * 1000;

function SafetyReassurance({ cardRef }: { cardRef: RefObject<HTMLDivElement> }) {
  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      role="status"
      aria-live="polite"
      className="rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.07] p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div className="min-w-0 space-y-2">
          <p className="text-sm font-semibold text-foreground">
            Seeing an “unsafe app” warning? That’s expected — and you’re in the right place.
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Android shows this warning when an app is installed directly instead of from Google
            Play. Rutex Master is not on Play Store yet, so Play Protect cannot recognise it
            automatically. It is not a virus report.
          </p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            <li className="flex items-start gap-1.5">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              This is the official Rutex Master build from our own download page.
            </li>
            <li className="flex items-start gap-1.5">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              Every release is signed and its SHA-256 checksum is verified before publishing.
            </li>
            <li className="flex items-start gap-1.5">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              The warning does not mean the app contains harmful software.
            </li>
          </ul>
          <p className="text-xs leading-relaxed text-muted-foreground">
            To continue, tap <span className="font-semibold text-foreground">More details</span>{" "}
            then <span className="font-semibold text-foreground">Install anyway</span>, or allow
            your browser to install apps when Android asks. If anything ever looks different from
            this page, stop and contact support before installing.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function DownloadApp() {
  const [searchParams] = useSearchParams();
  const [platform, setPlatform] = useState<WebPlatform>(() => detectWebPlatform());
  const [inAppBrowser, setInAppBrowser] = useState(() => isInAppBrowser());
  const [latestRelease, setLatestRelease] = useState<ReleaseInfo | null>(null);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [releaseCheckFailed, setReleaseCheckFailed] = useState(false);
  const [requiresReinstall, setRequiresReinstall] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [showSafetyNote, setShowSafetyNote] = useState(false);
  const safetyRef = useRef<HTMLDivElement>(null);
  const reduceMotion = Boolean(useReducedMotion());

  const inviteToken = normalizeGroupInviteToken(searchParams.get("invite"));
  const program = normalizeGroupInviteProgram(searchParams.get("program"));
  const invitePath = inviteToken ? buildGroupInvitePath(inviteToken, program) : "";
  const inviteAppUrl = inviteToken ? buildGroupInviteAppUrl(inviteToken, program) : "";
  const webJoinPath = invitePath ? `${invitePath}&web=1` : "";
  const downloadPath = inviteToken
    ? buildGroupInviteDownloadPath(inviteToken, program)
    : "/download";
  const downloadPageUrl = `${APP_URL}${downloadPath}`;

  const refreshRelease = useCallback(async (): Promise<ReleaseInfo | null> => {
    // Read the manifest every time instead of trusting a page that may have
    // been left open since the previous release. fetchLatestRelease adds a
    // cache-busting nonce, so this always resolves the newest published APK.
    const [release, installed] = await Promise.all([
      fetchLatestRelease({
        baseUrl: DOWNLOAD_RELEASE_BASE_URL,
        apkFileName: DOWNLOAD_APK_FILE_NAME,
      }),
      getInstalledVersion(),
    ]);

    if (!release) {
      // Keep the last verified release visible on a transient network error.
      // The click handler still refuses to start a download without a fresh
      // manifest, so a stale APK can never be offered as the latest one.
      setReleaseCheckFailed(true);
      setLatestVersion((current) => current ?? "Temporarily unavailable");
      return null;
    }

    const migrationRequiresReinstall =
      release.requiresReinstall === true &&
      (!installed || isNewer(installed.versionCode, release.versionCode));
    setRequiresReinstall(migrationRequiresReinstall);
    setReleaseCheckFailed(false);
    setDownloadError("");
    // The download page is the explicit clean-install path. The native
    // updater still blocks this release from being installed over the old
    // package; the page explains the data-loss consequence before download.
    setLatestRelease(release);
    const date = release.builtAt ? new Date(release.builtAt) : null;
    setLatestVersion(
      `v${release.versionName}` +
        (date && !Number.isNaN(date.getTime())
          ? ` · ${date.toLocaleDateString(undefined, {
              year: "numeric",
              month: "short",
              day: "numeric",
            })}`
          : ""),
    );
    return release;
  }, []);

  useEffect(() => {
    setPlatform(detectWebPlatform());
    setInAppBrowser(isInAppBrowser());
    void refreshRelease();

    const refreshWhenActive = () => {
      if (document.visibilityState === "visible") void refreshRelease();
    };

    const interval = window.setInterval(refreshWhenActive, RELEASE_REFRESH_MS);
    window.addEventListener("focus", refreshWhenActive);
    document.addEventListener("visibilitychange", refreshWhenActive);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshWhenActive);
      document.removeEventListener("visibilitychange", refreshWhenActive);
    };
  }, [refreshRelease]);

  useEffect(() => {
    if (!showSafetyNote) return;
    safetyRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "center",
    });
    safetyRef.current?.focus({ preventScroll: true });
  }, [showSafetyNote, reduceMotion]);

  const downloadAPK = async () => {
    if (downloading) return;

    setShowSafetyNote(true);
    setDownloading(true);
    setDownloadError("");

    // Resolve the manifest again at click time. A visitor may have opened this
    // page before a newer build was published; never serve the old URL in that
    // case. If the fresh check fails, do not fall back to a possibly stale APK.
    let freshRelease: ReleaseInfo | null = null;
    try {
      freshRelease = await refreshRelease();
    } catch {
      freshRelease = null;
    }

    if (!freshRelease) {
      setDownloadError(
        "Could not verify the newest APK right now. Check your connection and try again.",
      );
      setDownloading(false);
      return;
    }

    // Use a real link click instead of window.open(): browsers return null
    // from noopener popups even when they succeed, and navigating the page
    // away would hide the Play Protect reassurance below.
    const link = document.createElement("a");
    link.href = freshRelease.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => setDownloading(false), 3000);
  };

  const copyDirectApkLink = async () => {
    if (!latestRelease) return;
    const copied = await writeClipboardText(latestRelease.url);
    if (copied) {
      toast.success("Direct APK link copied — paste it into Chrome to download");
    } else {
      toast.error("Could not copy the link. Open this page in Chrome and tap Download APK.");
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-muted/30 px-4 py-8 sm:p-6">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <motion.header
          initial={reduceMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-3 text-center"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/[0.07] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
            <ShieldCheck className="h-3.5 w-3.5" />
            {platform === "ios" ? "iPhone & iPad web app" : "Official app download"}
          </span>
          <div className="space-y-2">
            <Smartphone className="mx-auto h-12 w-12 text-primary" />
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Rutex Master for JUPEB &amp; JAMB
            </h1>
            <p className="mx-auto max-w-2xl text-pretty text-sm text-muted-foreground sm:text-base">
              {platform === "ios"
                ? "Use the full Rutex Master web app on iPhone and iPad. Add it to your Home Screen for an app-like experience — no download needed."
                : "Install the Android app for a faster, offline-friendly study experience."}
            </p>
          </div>
        </motion.header>

        {inviteToken && (
          <motion.section
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            aria-labelledby="invite-download-heading"
            className="rounded-3xl border border-primary/25 bg-primary/[0.06] p-4 shadow-sm sm:p-5"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                <Users className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 id="invite-download-heading" className="text-base font-bold">
                  You’re invited to a study group
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {platform === "ios"
                    ? "You can join right here in your browser. Add Rutex Master to your Home Screen afterwards for an app-like experience."
                    : platform === "android"
                      ? "Install Rutex Master to join the group, or join in your browser if you prefer not to install. This page keeps your invite safe."
                      : "Open this invite on your phone to join the group. On a computer, you can still join in the browser."}
                </p>
              </div>
            </div>
            {platform === "ios" && inviteToken && (
              <Link
                to={webJoinPath}
                className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
              >
                Join group in browser
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
            {platform === "ios" && inAppBrowser && (
              <InAppBrowserNotice
                className="mt-3"
                link={inviteToken ? `${APP_URL}${webJoinPath}` : undefined}
              />
            )}
            {platform === "android" && (
              <a
                href={inviteAppUrl}
                className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-primary/35 bg-background/70 px-4 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 sm:w-auto"
              >
                Already installed? Open my invite
                <ArrowRight className="h-4 w-4" />
              </a>
            )}
            {platform === "desktop" && inviteToken && (
              <Link
                to={webJoinPath}
                className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 sm:w-auto"
              >
                Join group in browser
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </motion.section>
        )}

        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-3xl border bg-card p-5 shadow-xl sm:p-6"
        >
          {platform === "android" ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-xl border border-green-500/20 bg-green-500/10 p-3">
                <CheckCircle className="h-5 w-5 flex-shrink-0 text-green-500" />
                <p className="text-sm text-green-700 dark:text-green-300">
                  Your device is ready for the native app
                </p>
              </div>

              {inAppBrowser && <InAppBrowserNotice className="text-left" />}

              {requiresReinstall && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                >
                  <p className="font-semibold text-amber-800 dark:text-amber-200">
                    Fresh installation required
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    This release is signed with the new permanent key. Android will not install it
                    over the older app. Download this APK first, then uninstall the old JUPEB Master
                    app before installing the new one. Uninstalling permanently deletes any study
                    progress, syllabus sessions, streaks or bookmarks saved only on that phone.
                    Supabase account records remain online, but they are not a complete copy of
                    phone-only data. Continue only if you accept that loss.
                  </p>
                </div>
              )}

              {latestRelease ? (
                <button
                  onClick={downloadAPK}
                  disabled={downloading}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground shadow-lg transition-all hover:bg-primary/90 active:scale-[0.97] disabled:opacity-50"
                >
                  {downloading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Download className="h-5 w-5" />
                  )}
                  {downloading
                    ? "Opening..."
                    : requiresReinstall
                      ? "Download Fresh APK"
                      : "Download APK"}
                </button>
              ) : (
                <div
                  role="status"
                  className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-muted-foreground"
                >
                  {requiresReinstall
                    ? "The APK download is intentionally disabled until device-only learning data can be transferred safely. Keep your current app installed and use the web app below when needed."
                    : "The Android installer is temporarily unavailable while its signing and integrity details are verified. Your existing app and account data are unaffected. Use the web app below for now."}
                </div>
              )}

              {downloadError && (
                <p
                  role="alert"
                  className="rounded-xl bg-destructive/10 p-3 text-center text-xs text-destructive"
                >
                  {downloadError}
                </p>
              )}

              {latestRelease && (
                <button
                  type="button"
                  onClick={copyDirectApkLink}
                  className="mx-auto block text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  Download not starting? Copy the direct APK link
                </button>
              )}

              {showSafetyNote && <SafetyReassurance cardRef={safetyRef} />}

              <div className="space-y-1 text-center text-xs text-muted-foreground">
                <p>Latest version: {latestVersion ?? "Checking…"}</p>
                {latestRelease && (
                  <p>
                    {APK_INFO} ·{" "}
                    {releaseCheckFailed
                      ? "Could not check for a newer build"
                      : "Always the newest verified build"}
                  </p>
                )}
              </div>

              {requiresReinstall ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">
                  <p className="flex items-center gap-1.5 font-medium text-foreground">
                    <Shield className="h-3 w-3" /> Fresh-install steps
                  </p>
                  <ol className="mt-1 list-inside list-decimal space-y-0.5">
                    <li>Download the new APK above.</li>
                    <li>Only when ready, uninstall the older JUPEB Master app.</li>
                    <li>Open the downloaded APK and install it.</li>
                    <li>Sign in with the same account to restore cloud-backed records.</li>
                  </ol>
                  <p className="mt-2">
                    Do not uninstall until the APK has fully downloaded. Phone-only records that
                    never synced will be lost.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5 rounded-xl border bg-muted/50 p-3 text-xs">
                  <p className="flex items-center gap-1.5 font-medium">
                    <Shield className="h-3 w-3" /> Installation steps:
                  </p>
                  <ol className="list-inside list-decimal space-y-0.5 text-muted-foreground">
                    <li>Tap “Download APK” above.</li>
                    <li>Open the downloaded file when ready.</li>
                    <li>
                      If Play Protect warns you, choose “More details” → “Install anyway”.
                    </li>
                    <li>Open Rutex Master and sign in again.</li>
                    {inviteToken && (
                      <li>Tap “Open my invite” above to join your group.</li>
                    )}
                  </ol>
                </div>
              )}

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-card px-2 text-muted-foreground">Or use PWA</span>
                </div>
              </div>

              <Link
                to="/"
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-border px-6 py-3 text-sm font-medium transition-all hover:bg-muted/50"
              >
                <Zap className="h-4 w-4 text-primary" />
                Open Web App (Add to Home Screen)
              </Link>
            </div>
          ) : platform === "ios" ? (
            <div className="space-y-3 py-4 text-center">
              <Smartphone className="mx-auto h-10 w-10 text-muted-foreground" />
              {inAppBrowser && !inviteToken && (
                <InAppBrowserNotice className="text-left" />
              )}
              <p className="text-sm text-muted-foreground">
                The iOS app is coming soon. For now, use the web app:
              </p>
              <ol className="list-inside list-decimal space-y-1 text-left text-xs text-muted-foreground">
                <li>
                  Tap Share <span className="font-medium">(square with arrow)</span>
                </li>
                <li>
                  Scroll down and tap <span className="font-medium">Add to Home Screen</span>
                </li>
                <li>
                  Tap <span className="font-medium">Add</span> (top right)
                </li>
              </ol>
              {inviteToken && (
                <Link
                  to={webJoinPath}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  Open my group invite
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border px-5 py-2.5 text-sm font-medium transition-colors hover:bg-muted/50"
              >
                Continue to Web App
              </Link>
            </div>
          ) : (
            <div className="space-y-3 py-4 text-center">
              <Monitor className="mx-auto h-10 w-10 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                You’re on a desktop. Open this page on your Android phone, or scan:
              </p>
              <div className="flex justify-center">
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(downloadPageUrl)}`}
                  alt="QR code for the Android download page"
                  className="h-40 w-40 rounded-xl"
                  loading="lazy"
                  onError={(event) => {
                    (event.target as HTMLImageElement).style.display = "none";
                  }}
                />
              </div>
              {requiresReinstall && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-left text-xs text-muted-foreground"
                >
                  This is a fresh-install APK signed with the new permanent key. Download it first.
                  Installing requires removing the older app, which permanently erases any progress
                  stored only on that phone. Cloud account records remain available but may not
                  include every local-only item.
                </div>
              )}
              {latestRelease ? (
                <button
                  onClick={downloadAPK}
                  disabled={downloading}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
                >
                  {downloading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  {downloading
                    ? "Checking latest..."
                    : requiresReinstall
                      ? "Download Fresh APK"
                      : "Download APK for Android"}
                </button>
              ) : (
                <p role="status" className="text-xs text-muted-foreground">
                  {requiresReinstall
                    ? "The fresh-install APK is not available yet. Keep the older app installed until the new APK download is ready."
                    : "The Android installer is temporarily unavailable while its signing and integrity details are verified."}
                </p>
              )}
              <div className="space-y-1 text-center text-xs text-muted-foreground">
                <p>Latest version: {latestVersion ?? "Checking…"}</p>
                {latestRelease && (
                  <p>
                    {APK_INFO} ·{" "}
                    {releaseCheckFailed
                      ? "Could not check for a newer build"
                      : "Always the newest verified build"}
                  </p>
                )}
              </div>
              {downloadError && (
                <p
                  role="alert"
                  className="rounded-xl bg-destructive/10 p-3 text-center text-xs text-destructive"
                >
                  {downloadError}
                </p>
              )}
              {showSafetyNote && <SafetyReassurance cardRef={safetyRef} />}
              {inviteToken && (
                <Link
                  to={webJoinPath}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border px-5 py-2.5 text-sm font-medium transition-colors hover:bg-muted/50"
                >
                  Open my group invite in the browser
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border px-5 py-2.5 text-sm font-medium transition-colors hover:bg-muted/50"
              >
                <Zap className="h-4 w-4" />
                Open Web App
              </Link>
            </div>
          )}
        </motion.div>

        {inviteToken && platform === "android" && (
          <p className="text-center text-xs text-muted-foreground">
            Prefer not to install?{" "}
            <Link to={webJoinPath} className="font-semibold text-primary underline underline-offset-4">
              Join this group in your browser instead
            </Link>
            .
          </p>
        )}

        <section aria-labelledby="download-plans-heading" className="space-y-3 pt-2">
          <div className="mx-auto max-w-2xl text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
              Subscription plans
            </span>
            <h2
              id="download-plans-heading"
              className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl"
            >
              Choose how long you want to study
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
              Your {program === "jamb" ? "JAMB / UTME" : "JUPEB"} plan unlocks the AI tutor, past
              questions, syllabus tools and every study feature in the app.
            </p>
          </div>
          <SubscriptionPlans programId={program} compact />
        </section>

        <div className="space-y-2 pb-[max(1rem,env(safe-area-inset-bottom,0px))] text-center">
          <p className="text-xs text-muted-foreground">
            {platform === "ios"
              ? "Official Rutex Master web app • iPhone & iPad • Add to Home Screen for the app experience"
              : "Official Rutex Master download • Android 8.0+ • Signed and checksum-verified releases"}
          </p>
          <Link
            to="/"
            className="text-xs text-muted-foreground underline underline-offset-4 hover:text-primary"
          >
            Back to web app
          </Link>
        </div>
      </div>
    </div>
  );
}
