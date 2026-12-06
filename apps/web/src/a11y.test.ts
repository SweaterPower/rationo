import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * R-5.4 guard. The audit itself is visual (a screenshot does not fail a gate),
 * so what is pinned here is the wiring that actually regresses:
 *
 *  - every icon-only control carries a name for screen readers
 *  - nothing is reachable on hover only (the name/remove buttons on cards,
 *    meals and shopping rows used to be `opacity-0 group-hover:opacity-100`,
 *    which simply did not exist for a keyboard or a touch user)
 *  - the dialogs are announced as dialogs and can be closed with Escape
 *  - the week grid and the tab strip use the ARIA pattern the browser expects
 *  - the colour tokens still clear WCAG AA (contrast is computed, not guessed)
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here);

const read = (rel: string) => readFileSync(resolve(src, rel), 'utf8');

const SCREENS = [
  { name: 'planner', path: 'app/planner/page.tsx' },
  { name: 'recipes', path: 'app/planner/recipes/page.tsx' },
  { name: 'deleted plans', path: 'app/planner/deleted/page.tsx' },
  { name: 'plan detail', path: 'app/planner/plans/[id]/page.tsx' },
  { name: 'profile', path: 'app/profile/page.tsx' },
];

describe('R-5.4 — hover-only controls are also reachable', () => {
  it.each(SCREENS)('$name keeps every hover-revealed control focusable', ({ path }) => {
    const code = read(path);
    // `focus-visible:opacity-100` next to every `group-hover:opacity-100`.
    const hoverOnly = code.match(/group-hover:opacity-[a-z0-9]+/g) ?? [];
    const focusable = code.match(/focus-visible:opacity-[a-z0-9]+/g) ?? [];
    expect(hoverOnly.length).toBe(focusable.length);
  });

  it('the plan grid no longer hides Move/remove behind hover', () => {
    const code = read('app/planner/plans/[id]/page.tsx');
    expect(code).toContain('Move…');
    expect(code).not.toMatch(/text-\[10px\] text-\[var\(--primary\)\] opacity-0/);
  });

  it('planner cards keep the delete button in the tab order', () => {
    expect(read('app/planner/page.tsx')).toContain('focus-visible:opacity-100');
  });
});

describe('R-5.4 — icon-only controls have an accessible name', () => {
  /** Every JSX <button …> that has no readable text child must have aria-label. */
  function buttonsWithoutName(code: string): string[] {
    const offenders: string[] = [];
    const buttonRe = /<button\b([\s\S]*?)>([\s\S]*?)<\/button>/g;
    let m: RegExpExecArray | null;
    while ((m = buttonRe.exec(code))) {
      const attrs = m[1] ?? '';
      const children = m[2] ?? '';
      if (/aria-label=|aria-labelledby=/.test(attrs)) continue;
      const text = children
        .replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '')
        .replace(/<[^>]+>/g, '')
        .trim();
      // JSX text children and string literals inside `{...}` both name a button;
      // only server expressions like `{count}` leave nothing to announce.
      const literal = text.replace(/\{[^{}]*\}/g, (expr) =>
        /'[A-Za-z][^']*'|"[A-Za-z][^"]*"/.test(expr) ? 'name' : '',
      );
      if (literal.replace(/[^A-Za-zА-Яа-я0-9]/g, '').length > 0) continue;
      offenders.push(`<button${attrs.slice(0, 60)}…>`);
    }
    return offenders;
  }

  it.each(SCREENS)('$name names every icon-only button', ({ path }) => {
    expect(buttonsWithoutName(read(path))).toEqual([]);
  });

  it('decorative glyphs are hidden from the accessibility tree', () => {
    for (const glyph of ['−', '+', '✕']) {
      const plan = read('app/planner/plans/[id]/page.tsx');
      expect(plan).toContain(`<span aria-hidden="true">${glyph}</span>`);
    }
    expect(read('app/planner/layout.tsx')).toContain('aria-hidden="true"');
  });
});

describe('R-5.4 — focus order and keyboard navigation', () => {
  it('the sidebar offers a skip link to the main content first', () => {
    const code = read('app/planner/layout.tsx');
    expect(code).toContain('href="#main-content"');
    expect(code).toContain('Skip to main content');
    expect(code).toContain('id="main-content"');
  });

  it('the current page is exposed with aria-current', () => {
    const code = read('app/planner/layout.tsx');
    expect(code.match(/aria-current=/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('the plan tabs use the tablist/tab/tabpanel pattern with arrow keys', () => {
    const code = read('app/planner/plans/[id]/page.tsx');
    expect(code).toContain('role="tablist"');
    expect(code).toContain('role="tab"');
    expect(code).toContain('role="tabpanel"');
    expect(code).toContain('aria-selected={tab === t.id}');
    expect(code).toContain("e.key !== 'ArrowRight'");
    expect(code).toContain('tabIndex={tab === t.id ? 0 : -1}');
  });

  it('the week grid is a table with header cells', () => {
    const code = read('app/planner/plans/[id]/page.tsx');
    expect(code).toContain('<caption className="sr-only">');
    expect(code.match(/scope="col"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(code).toContain('scope="row"');
  });

  it('lazy dialogs are announced and closable with Escape', () => {
    const modal = read('components/ui/Modal.tsx');
    expect(modal).toContain('role="dialog"');
    expect(modal).toContain('aria-modal="true"');
    expect(modal).toContain('aria-labelledby={labelledBy}');
    expect(modal).toContain("event.key === 'Escape'");
    // Tab cannot leave the panel.
    expect(modal).toContain("event.key !== 'Tab'");
  });

  it('a tall dialog scrolls inside its capped panel instead of clipping', () => {
    const modal = read('components/ui/Modal.tsx');
    // The panel keeps its height cap...
    expect(modal).toContain('max-h-[85vh]');
    // ...and the body inside it always scrolls, with min-h-0 so the flex child
    // can actually shrink. A body that only scrolls behind an opt-in flag lets
    // long lists and the footer bar hang past the panel edge, where the page
    // behind cannot scroll to them either.
    expect(modal).toMatch(/<div className="[^"]*\boverflow-y-auto\b[^"]*">\{children\}<\/div>/);
    expect(modal).toMatch(/<div className="[^"]*\bmin-h-0\b[^"]*">\{children\}<\/div>/);
    expect(modal).not.toContain('scrollBody');
  });

  it('focus comes back to a live control after a dialog closes', () => {
    const modal = read('components/ui/Modal.tsx');
    // Detached nodes are skipped: focusing one drops focus to <body>.
    expect(modal).toContain('isConnected');

    // The picker and the move sheet replace their own trigger (a recipe row, a
    // Move… button), so the page — not the dialog — decides where focus lands:
    // the grid cell that now holds the meal.
    const plan = read('app/planner/plans/[id]/page.tsx');
    expect(plan).toContain("from '@/components/ui/Modal'");
    expect(plan.match(/<Modal/g)?.length).toBe(2);
    expect(plan).toContain('data-cell=');
    expect(plan).toContain('setFocusCell(cell)');
  });
});

describe('R-5.4 — forms stay labelled', () => {
  it('profile fields are tied to <label htmlFor> or fieldset/legend', () => {
    const code = read('app/profile/page.tsx');
    for (const id of [
      'allergy-input',
      'disliked-input',
      'calorie-target',
      'meals-per-day',
      'protein-pct',
      'fat-pct',
      'carb-pct',
    ]) {
      expect(code).toContain(`htmlFor="${id}"`);
      expect(code).toContain(`id="${id}"`);
    }
    expect(code.match(/<fieldset>/g)?.length).toBe(3);
    expect(code.match(/<legend/g)?.length).toBe(3);
  });

  it('toggle chips expose their state as aria-pressed', () => {
    const code = read('app/profile/page.tsx');
    expect(code.match(/aria-pressed=\{on\}/g)?.length).toBe(2);
  });
});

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

  it('keyboard focus is always painted', () => {
    expect(css).toContain(':focus-visible');
    expect(css).toContain('outline: 2px solid var(--primary)');
    expect(css).toContain('prefers-reduced-motion');
  });
});
