package com.jupeb.master;

import android.app.Activity;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Applies the owner-controlled capture setting to the native Android window. */
@CapacitorPlugin(name = "CaptureProtection")
public class CaptureProtectionPlugin extends Plugin {

    @PluginMethod
    public void setEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("The enabled setting must be a boolean");
            return;
        }

        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("The Android activity is not available");
            return;
        }

        activity.runOnUiThread(() -> {
            if (activity.isFinishing()) {
                call.reject("The Android activity is closing");
                return;
            }

            MainActivity.setCaptureProtectionEnabled(enabled);
            MainActivity.applyCaptureProtection(activity.getWindow());
            call.resolve();
        });
    }
}
