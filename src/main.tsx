import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App.tsx";
import "./index.css";
import { ThemeProvider } from "next-themes";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installChunkLoadRecovery } from "./lib/chunk-load-recovery";

// Recover automatically when a lazy route chunk disappears after a deploy.
installChunkLoadRecovery();

// Android insets are consumed by the native content container before render.
// Mark the platform up front so CSS cannot apply a second top safe-area offset.
if (Capacitor.getPlatform() === "android") {
  document.documentElement.classList.add("native-android");
}

// Lets the inline boot fallback in index.html know React actually started.
(window as Window & { __RUTEX_BOOTED__?: boolean }).__RUTEX_BOOTED__ = true;

const rootElement = document.getElementById("root");
if (!rootElement) {
  document.body.textContent = "Rutex Master(Jupeb) could not find its application root. Please reload the app.";
} else {
  rootElement.querySelector("#rutex-boot-fallback")?.remove();
  createRoot(rootElement).render(
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </ThemeProvider>,
  );
}
