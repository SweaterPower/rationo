'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Optional custom fallback UI. */
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

/**
 * Catches render-time errors in the subtree and shows a recoverable fallback
 * instead of unmounting the whole app.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI error boundary caught an error:', error, info);
  }

  private reset = () => this.setState({ hasError: false, error: null });

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    if (this.props.fallback) return this.props.fallback;

    return (
      <div className="flex items-center justify-center min-h-[200px] p-6">
        <div className="text-center max-w-md">
          <p className="text-base font-semibold text-[var(--foreground)]">Something went wrong</p>
          <p className="text-sm text-[var(--muted-foreground)] mt-1 break-words">
            {this.state.error?.message ?? 'An unexpected UI error occurred.'}
          </p>
          <button
            onClick={this.reset}
            className="mt-4 px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)]"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }
}
