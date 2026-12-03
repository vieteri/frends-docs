"use client";

import { Component, type ReactNode } from "react";

/**
 * Catches a thread that cannot load, typically a hand-edited `?c=` or `?q=` that is not an id the
 * server accepts (Convex throws from the query hook). It shows `fallback` and resets by itself when
 * `resetKey` changes, without remounting its children, so the composer keeps its focus. Whatever it
 * catches is logged.
 */
export class ThreadBoundary extends Component<
  { resetKey: string; fallback: ReactNode; children: ReactNode },
  { hasError: boolean; resetKey: string }
> {
  state = { hasError: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { hasError: boolean; resetKey: string }) {
    return props.resetKey === state.resetKey ? null : { hasError: false, resetKey: props.resetKey };
  }

  componentDidCatch(error: Error) {
    // An unreadable id is expected; anything else (a render crash in one answer) must not vanish silently.
    console.error("Ask thread failed to render:", error);
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}
