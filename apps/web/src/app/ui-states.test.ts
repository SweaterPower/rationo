import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * R-5.3 guard, narrowed by R-5.9.
 *
 * The four list screens — skeleton while loading, `ErrorState` on failure with
 * a real retry, `EmptyState` with a working call to action, a load error kept
 * apart from an action error — are now mounted and checked as a real render in
 * `src/__tests__/ui-states.dom.test.tsx`. Reading their source for imports and
 * attribute strings only made these tests red on a rename while the DOM tests
 * already cover the behaviour, so those blocks are gone.
 *
 * What stays here is the Next.js route boundary, which has no React tree we
 * mount: `app/loading.tsx` and `app/error.tsx` are rendered by the framework
 * on navigation errors, and nothing in jsdom exercises them. Their contract is
 * pinned by reading them: the route shows a skeleton, and a segment error is
 * humanized, offers **Try again** through `reset`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '..');

const read = (rel: string) => readFileSync(resolve(src, rel), 'utf8');

describe('R-5.3 — route-level loading.tsx and error.tsx are not stubs', () => {
  it('the route shows a page skeleton while a segment loads', () => {
    expect(read('app/loading.tsx')).toContain('PageSkeleton');
  });

  it('a segment error is humanized and offers Try again through reset', () => {
    const err = read('app/error.tsx');
    expect(err).toContain('reset');
    expect(err).toContain('Try again');
    expect(err).toContain('humanizeError');
  });
});
