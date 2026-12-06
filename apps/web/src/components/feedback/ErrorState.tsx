'use client';

import { humanizeError } from '@/lib/error-message';

export interface ErrorStateProps {
  /** Short human headline, e.g. "We couldn't load your plans". */
  title: string;
  /** Raw error from the client — humanized before it is shown. */
  error?: string | null;
  /** Repeats the action that failed. Omitted when retrying cannot help. */
  onRetry?: () => void;
  /** Clears the message when there is nothing to retry. */
  onDismiss?: () => void;
  /** Optional second line explaining what to do if retry does not help. */
  hint?: string;
  /** `page` fills the content area; `inline` is the compact banner. */
  variant?: 'page' | 'inline';
}

/**
 * Human-readable error with a way out: the raw technical string never reaches
 * the screen unmapped, and "Try again" really repeats the failed action — it is
 * never a button that just hides the message.
 */
export function ErrorState({
  title,
  error,
  onRetry,
  onDismiss,
  hint,
  variant = 'page',
}: ErrorStateProps) {
  const message = humanizeError(error);

  if (variant === 'inline') {
    return (
      <div
        role="alert"
        className="mb-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm flex flex-wrap items-start gap-3"
      >
        <div className="min-w-0 flex-1">
          <p className="font-medium text-[var(--error-text)]">{title}</p>
          <p className="text-[var(--muted-foreground)] mt-0.5">{message}</p>
        </div>
        <div className="shrink-0 flex items-center gap-2">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-3 py-1.5 border border-[var(--border)] bg-white rounded-lg text-xs font-medium hover:bg-[var(--muted)]"
            >
              Try again
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="text-xs text-[var(--muted-foreground)] underline"
            >
              Dismiss
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div role="alert" className="border border-red-200 bg-red-50 rounded-xl px-6 py-10 text-center">
      <p className="text-lg font-medium text-[var(--foreground)]">{title}</p>
      <p className="text-sm text-[var(--muted-foreground)] mt-2 max-w-lg mx-auto">{message}</p>
      {hint && <p className="text-xs text-[var(--muted-foreground)] mt-2">{hint}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-5 px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm font-medium hover:bg-[var(--primary-hover)]"
        >
          Try again
        </button>
      )}
    </div>
  );
}
