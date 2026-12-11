import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * R-5.4 guard, narrowed by R-5.9.
 *
 * Everything that can be observed on a mounted screen now is: names in the
 * accessibility tree, the skip link, `aria-current`, the hover-vs-focus-visible
 * pair, the tab strip, the week table, the dialogs and the focus hand-off all
 * live in `ui-states.dom.test.tsx` (loading/error/empty),
 * `shell-nav.dom.test.tsx` (skip link, `aria-current`, hover reveal),
 * `planner-page.test.tsx` and `plan-detail-dialogs.dom.test.tsx`. Reading
 * source text for those only made the tests brittle (a rename turned them red)
 * without making them stronger.
 *
 * What stays here is what a DOM cannot show in jsdom:
 *
 *  - colour contrast, computed from the tokens in `globals.css`
 *  - the global CSS rules that make focus visible and motion optional
 *
 * `docs/a11y-audit.md` keeps the split honest: what is covered by tests and
 * what still needs a person.
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here);

const read = (rel: string) => readFileSync(resolve(src, rel), 'utf8');

describe('R-5.4 — colour contrast meets WCAG AA', () => {
  const css = read('app/globals.css');

  const token = (name: string): string => {
    const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
    const value = m?.[1];
    if (!value) throw new Error(`token --${name} is missing from globals.css`);
    return value;
  };

  const luminance = (hex: string): number => {
    const n = hex.replace('#', '');
    const channel = (i: number) => {
      const v = parseInt(n.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  };

  const ratio = (a: string, b: string): number => {
    const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it('body text and muted text clear 4.5:1 on both surfaces', () => {
    expect(ratio(token('foreground'), token('background'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('muted-foreground'), token('background'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('muted-foreground'), token('muted'))).toBeGreaterThanOrEqual(4.5);
  });

  it('primary buttons carry white text at AA', () => {
    expect(ratio('#ffffff', token('primary'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#ffffff', token('primary-hover'))).toBeGreaterThanOrEqual(4.5);
  });

  it('error text on the red panels is dark enough', () => {
    // The tinted panels are Tailwind red-50 / red-100.
    expect(ratio(token('error-text'), '#fef2f2')).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('error-text'), '#ffffff')).toBeGreaterThanOrEqual(4.5);
    // The brand red is a fine border/icon colour but too light for body text
    // on the tinted panel — that is why `--error-text` exists.
    expect(ratio(token('error'), '#fef2f2')).toBeLessThan(4.5);
  });

  it('links on the muted sidebar clear AA', () => {
    expect(ratio(token('primary'), token('muted'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('R-5.4 — global CSS keeps focus visible and motion optional', () => {
  const css = read('app/globals.css');

  it('keyboard focus is always painted', () => {
    expect(css).toContain(':focus-visible');
    expect(css).toContain('outline: 2px solid var(--primary)');
    expect(css).toContain('prefers-reduced-motion');
  });
});
