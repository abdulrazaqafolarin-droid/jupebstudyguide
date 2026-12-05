import { Capacitor, registerPlugin } from "@capacitor/core";
import { supabase } from "@/integrations/supabase/client";

type NativeCaptureProtectionPlugin = {
  setEnabled(options: { enabled: boolean }): Promise<void>;
};

type RpcResponse = {
  data: unknown;
  error: { message: string } | null;
};

type CaptureProtectionRpc = (
  functionName: string,
  args?: Record<string, unknown>,
) => PromiseLike<RpcResponse>;

const nativeCaptureProtection = registerPlugin<NativeCaptureProtectionPlugin>("CaptureProtection");
const captureProtectionRpc = supabase.rpc.bind(supabase) as unknown as CaptureProtectionRpc;

/** Read the shared setting through an authenticated, read-only database function. */
export async function getCaptureProtectionEnabled(): Promise<boolean> {
  const { data, error } = await captureProtectionRpc("get_capture_protection_enabled");
  if (error) throw new Error(error.message || "Could not read capture-protection setting.");
  if (typeof data !== "boolean") throw new Error("The server returned an invalid capture-protection setting.");
  return data;
}

/** Change the shared setting; the database function independently enforces owner-admin access. */
export async function updateCaptureProtectionEnabled(enabled: boolean): Promise<void> {
  const { data, error } = await captureProtectionRpc("set_capture_protection_enabled", {
    p_enabled: enabled,
  });
  if (error) throw new Error(error.message || "Could not save capture-protection setting.");
  if (data !== enabled) throw new Error("The server did not confirm the requested setting.");
}

/** Applies only to the Android native window. Web/PWA and iOS are unaffected. */
export async function applyNativeCaptureProtection(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;
  await nativeCaptureProtection.setEnabled({ enabled });
}
