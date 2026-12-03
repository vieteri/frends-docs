"use client";

import { Component, ErrorInfo, ReactNode } from "react";
import { buttonClass, Gateway } from "./ui";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      // Class component: no hooks, so the copy is bilingual inline.
      return (
        <div className="flex min-h-[60vh] items-center justify-center px-4 py-16">
          <div className="w-full max-w-md rounded-task border-stroke border-line/70 bg-surface p-6 text-center">
            <Gateway marker="exclusive" className="mx-auto h-10 w-10 fill-err-soft text-err" />
            <h1 className="mt-4 text-lg font-semibold text-ink">Something went wrong · Jokin meni pieleen</h1>
            <p className="mt-2 text-base text-ink-2">Reload the page to continue. · Lataa sivu uudelleen jatkaaksesi.</p>
            {process.env.NODE_ENV === "development" && this.state.error && (
              <details className="mt-4 text-left">
                <summary className="cursor-pointer text-sm font-medium text-ink-2">Error details</summary>
                <pre className="mt-2 max-h-60 overflow-auto rounded-control bg-panel p-3 font-mono text-xs text-err">
                  {this.state.error.message}
                  {"\n"}
                  {this.state.error.stack}
                </pre>
              </details>
            )}
            <button type="button" onClick={() => window.location.reload()} className={buttonClass("primary", "md", "mt-6 w-full")}>
              Reload · Lataa uudelleen
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
