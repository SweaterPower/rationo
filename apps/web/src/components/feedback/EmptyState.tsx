import Link from 'next/link';
import type { ReactNode } from 'react';

export interface EmptyStateAction {
  label: string;
  onClick?: () => void;
  href?: string;
}

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: string;
  /** Primary call to action — a button (`onClick`) or a link (`href`). */
  action?: EmptyStateAction;
  /** Secondary line under the action, e.g. a "back" link. */
  children?: ReactNode;
}

const ACTION_CLASS =
  'inline-block mt-5 px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm font-medium hover:bg-[var(--primary-hover)]';

/**
 * Shown in place of an empty table or list: says what is missing and gives the
 * one action that fixes it, instead of leaving the user in front of a blank box.
 */
export function EmptyState({ title, description, icon, action, children }: EmptyStateProps) {
  return (
    <div className="border border-dashed border-[var(--border)] rounded-xl bg-[var(--card)] px-6 py-14 text-center">
      {icon && (
        <div className="text-3xl mb-3" aria-hidden="true">
          {icon}
        </div>
      )}
      <p className="text-lg font-medium text-[var(--foreground)]">{title}</p>
      {description && (
        <p className="text-sm text-[var(--muted-foreground)] mt-1 max-w-md mx-auto">
          {description}
        </p>
      )}
      {action &&
        (action.href ? (
          <Link href={action.href} className={ACTION_CLASS}>
            {action.label}
          </Link>
        ) : (
          <button type="button" onClick={action.onClick} className={ACTION_CLASS}>
            {action.label}
          </button>
        ))}
      {children}
    </div>
  );
}
