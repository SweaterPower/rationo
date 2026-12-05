import type { ReactNode } from 'react';

/**
 * Loading placeholders.
 *
 * Every skeleton is decorative (`aria-hidden`): screen readers get a single
 * `LoadingRegion` announcement instead of a wall of empty boxes.
 */

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-[var(--border)] ${className}`}
    />
  );
}

export function LoadingRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

function CardSkeleton() {
  return (
    <div className="border border-[var(--border)] rounded-lg p-4 bg-[var(--card)]">
      <div className="flex items-start justify-between gap-3">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-4 w-14 rounded-full" />
      </div>
      <Skeleton className="h-3 w-32 mt-3" />
      <Skeleton className="h-3 w-20 mt-2" />
    </div>
  );
}

/** Plan list: what `/planner` shows while the list is on its way. */
export function PlansSkeleton() {
  return (
    <LoadingRegion label="Loading your meal plans…">
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <CardSkeleton key={i} />
        ))}
      </div>
    </LoadingRegion>
  );
}

/** Recipe library: what `/planner/recipes` shows while recipes load. */
export function RecipesSkeleton() {
  return (
    <LoadingRegion label="Loading your recipes…">
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="border border-[var(--border)] rounded-lg p-4 bg-[var(--card)]">
            <div className="flex items-start justify-between gap-3">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-16" />
            </div>
            <Skeleton className="h-3 w-28 mt-3" />
            <Skeleton className="h-3 w-full mt-3" />
            <Skeleton className="h-3 w-5/6 mt-2" />
            <Skeleton className="h-3 w-2/3 mt-2" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

/** Deleted plans list: three soft rows. */
export function DeletedPlansSkeleton() {
  return (
    <LoadingRegion label="Loading recently deleted plans…">
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="border border-[var(--border)] rounded-lg p-4 flex items-center justify-between gap-3"
          >
            <div className="w-full">
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-3 w-56 mt-2" />
              <Skeleton className="h-3 w-40 mt-2" />
            </div>
            <Skeleton className="h-9 w-24 shrink-0" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

/** Plan detail: header, tabs and the week grid, shaped like the real table. */
export function PlanDetailSkeleton() {
  return (
    <LoadingRegion label="Loading this meal plan…">
      <Skeleton className="h-7 w-52" />
      <Skeleton className="h-3 w-64 mt-3" />

      <div className="flex gap-2 mt-6 mb-5">
        <Skeleton className="h-6 w-16" />
        <Skeleton className="h-6 w-32" />
      </div>

      <div className="border border-[var(--border)] rounded-lg p-2">
        <div className="grid grid-cols-4 gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
        <div className="grid grid-cols-4 gap-2 mt-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[84px]" />
          ))}
        </div>
      </div>
    </LoadingRegion>
  );
}

/** Whole-app fallback used by the root `loading.tsx`. */
export function PageSkeleton() {
  return (
    <LoadingRegion label="Loading…">
      <div className="max-w-5xl mx-auto p-6">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-3 w-64 mt-3" />
        <PlansSkeleton />
      </div>
    </LoadingRegion>
  );
}
