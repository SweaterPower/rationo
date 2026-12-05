'use client';

import { useEffect } from 'react';
import { humanizeError } from '@/lib/error-message';

/**
 * Route-level error boundary (App Router).
 *
 * Catches anything a screen throws while rendering — a bad payload, a client
 * component crash — and offers the two things that actually help: retry the
 * segment, or go back to the plan list.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Route error boundary:', error);
  }, [error]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full border border-red-200 bg-red-50 rounded-xl px-6 py-10 text-center">
        <p className="text-lg font-medium text-[var(--foreground)]">This page hit a problem</p>
        <p className="text-sm text-[var(--muted-foreground)] mt-2">
          {humanizeError(error.message)}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={reset}
            className="px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm font-medium hover:bg-[var(--primary-hover)]"
          >
            Try again
          </button>
          <a
            href="/planner"
            className="px-4 py-2 border border-[var(--border)] bg-white rounded-lg text-sm font-medium hover:bg-[var(--muted)]"
          >
            Back to plans
          </a>
        </div>
        {error.digest && (
          <p className="text-xs text-[var(--muted-foreground)] mt-4">
            Reference: <span className="font-mono">{error.digest}</span>
          </p>
        )}
      </div>
    </div>
  );
}
