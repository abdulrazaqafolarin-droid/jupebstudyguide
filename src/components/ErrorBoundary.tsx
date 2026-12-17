import { Component, type ReactNode, type ErrorInfo } from 'react';
import { AlertTriangle, RefreshCw, Wrench } from 'lucide-react';
import {
  isChunkLoadError,
  navigateToCacheReset,
  recoverFromChunkLoadError,
} from '@/lib/chunk-load-recovery';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

let reloading = false;

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
    // Auto-recover from stale chunk load failures after a deployment. Chrome,
    // Safari and Firefox use different messages, so use the shared detector.
    // The helper caps reloads and performs one service-worker/cache reset
    // before giving up, preventing an offline/broken loop.
    if (!reloading && isChunkLoadError(error)) {
      const outcome = recoverFromChunkLoadError();
      if (outcome !== 'none') reloading = true;
    }
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      const err = this.state.error;
      return (
        <div className="min-h-screen bg-background flex items-center justify-center p-4">
          <div className="text-center max-w-lg w-full">
            <AlertTriangle className="w-12 h-12 text-destructive mx-auto mb-4" />
            <h2 className="text-lg font-bold mb-2">Something went wrong</h2>
            <div
              className="text-xs text-left font-mono bg-muted p-3 rounded-lg overflow-auto max-h-48 mb-4"
              onClick={() => {
                const text = `Message: ${err?.message}\n\nStack:\n${err?.stack || 'N/A'}`;
                navigator.clipboard.writeText(text);
              }}
              title="Click to copy"
            >
              <p className="text-muted-foreground mb-1 font-sans text-[10px] uppercase tracking-wider">
                Error details (click to copy)
              </p>
              <p className="text-destructive mb-2">{err?.message || 'Unknown error'}</p>
              {err?.stack && (
                <pre className="text-[10px] text-muted-foreground whitespace-pre-wrap break-all leading-relaxed">
                  {err.stack}
                </pre>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
              >
                <RefreshCw className="w-4 h-4" /> Reload page
              </button>
              {isChunkLoadError(err) && (
                <button
                  onClick={() => navigateToCacheReset()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/80 transition-colors"
                >
                  <Wrench className="w-4 h-4" /> Repair &amp; reload
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
