import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { detectWebPlatform } from "@/lib/browser-environment";

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the legacy path for embedded browsers that block it.
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    return copied;
  } catch {
    return false;
  }
}

/**
 * Google OAuth and iOS "Add to Home Screen" do not work inside embedded
 * webviews (WhatsApp, Instagram, Facebook, Gmail). Point visitors at the
 * real browser before they hit the sign-in wall.
 */
export function InAppBrowserNotice({
  className = "",
  link,
}: {
  className?: string;
  /** The invite URL to copy when the current address is a sign-in page. */
  link?: string;
}) {
  const [copied, setCopied] = useState(false);
  const platform = detectWebPlatform();
  const browserName = platform === "android" ? "Chrome" : "Safari";

  const handleCopy = async () => {
    const ok = await copyToClipboard(link ?? window.location.href);
    if (!ok) {
      toast.error("Could not copy the link. Use your browser menu to open it in Safari.");
      return;
    }
    setCopied(true);
    toast.success("Invite link copied");
  };

  return (
    <div
      role="note"
      className={`rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-left ${className}`}
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-100">
        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
        Open this link in {browserName} to continue
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        You are using another app&apos;s built-in browser.
        {platform === "android"
          ? " APK downloads and Google sign-in do not start here."
          : " Google sign-in and “Add to Home Screen” do not work here."}{" "}
        Tap the browser menu (••• or Share) and choose{" "}
        <span className="font-medium text-foreground">Open in {browserName}</span>.
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-2 h-8 gap-1.5 text-xs"
        onClick={handleCopy}
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Link copied" : "Copy invite link"}
      </Button>
    </div>
  );
}
