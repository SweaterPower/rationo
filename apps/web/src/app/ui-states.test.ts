import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * R-5.3 guard. The states themselves are visual, so the cheap thing worth
 * pinning is the wiring that was previously missing:
 *
 *  - every list screen goes through `ErrorState` (which humanizes + offers retry)
 *  - every list screen shows a skeleton while loading, not bare "Loading…"
 *  - every list screen has a real empty state with a call to action
 *  - `ErrorState` really calls the retry callback (not just hides the banner)
 *
 * Without this, dropping one import silently brings back an empty table and a
 * raw "API returned HTTP 502" on screen, with every other gate still green.
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '..');

const read = (rel: string) => readFileSync(resolve(src, rel), 'utf8');

const SCREENS = [
  { name: 'planner', path: 'app/planner/page.tsx', skeleton: 'PlansSkeleton' },
  { name: 'recipes', path: 'app/planner/recipes/page.tsx', skeleton: 'RecipesSkeleton' },
  { name: 'deleted plans', path: 'app/planner/deleted/page.tsx', skeleton: 'DeletedPlansSkeleton' },
  { name: 'plan detail', path: 'app/planner/plans/[id]/page.tsx', skeleton: 'PlanDetailSkeleton' },
];

describe('R-5.3 — loading / error / empty states are wired on every screen', () => {
  it.each(SCREENS)('$name renders a skeleton while loading', ({ path, skeleton }) => {
    const code = read(path);
    expect(code).toContain(`import { ${skeleton} }`);
    expect(code).toContain(`<${skeleton} />`);
    // The placeholder that used to be the whole loading state.
    expect(code).not.toMatch(/>\s*Loading…\s*</);
  });

  it.each(SCREENS)('$name surfaces failures through ErrorState', ({ path }) => {
    const code = read(path);
    expect(code).toContain("from '@/components/feedback/ErrorState'");
    expect(code).toContain('<ErrorState');
    // A bare red <div> with the raw error string must not come back.
    expect(code).not.toContain('bg-red-50 text-sm text-[var(--error)]');
  });

  it.each(SCREENS)('$name offers a call to action when the list is empty', ({ path }) => {
    const code = read(path);
    expect(code).toContain("from '@/components/feedback/EmptyState'");
    expect(code).toContain('<EmptyState');
    expect(code).toMatch(/action=\{/);
  });

  it('the failed load has its own state, separate from action errors', () => {
    // Sharing one `error` between "list failed to load" and "delete failed"
    // was the original bug: a failed create left a permanent fake empty list.
    for (const { path } of SCREENS) {
      expect(read(path)).toContain('loadError');
    }
  });

  it('route-level loading.tsx and error.tsx exist and are not stubs', () => {
    expect(read('app/loading.tsx')).toContain('PageSkeleton');
    const err = read('app/error.tsx');
    expect(err).toContain('reset');
    expect(err).toContain('Try again');
    expect(err).toContain('humanizeError');
  });

  it('ErrorState renders the retry button only from onRetry and calls it', () => {
    const code = read('components/feedback/ErrorState.tsx');
    expect(code).toMatch(/onClick=\{onRetry\}/);
    expect(code).toContain('Try again');
    // Dismiss is a separate, explicitly-labelled control — never a second
    // "Try again" that only clears the message.
    expect(code).toMatch(/onDismiss/);
  });

  it('a retryable action passes a real callback, not a message clear', () => {
    const code = read('app/planner/plans/[id]/page.tsx');
    expect(code).toContain('retryAction');
    expect(code).toMatch(/fail\([^)]*\(\) =>/);
  });

  it('skeletons stay decorative for screen readers', () => {
    const code = read('components/feedback/Skeleton.tsx');
    expect(code).toContain('aria-hidden="true"');
    expect(code).toContain('aria-busy="true"');
    expect(code).toContain('sr-only');
  });
});
