import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The declarative half of the `test:live` guard (task R-C1).
 *
 * `live-env.test.ts` proves that the guard *works* when it is reached, and that
 * `turbo.json` passes both variables through. Neither touches the chain that
 * decides *whether* it is reached: the npm script → `vitest.live.config.ts` →
 * `globalSetup`. That chain is exactly where the original bug lived (`test:live`
 * used to be a plain `vitest run <file>` that skipped silently), and it is one
 * line in `package.json` away from coming back — silently, with every gate
 * green. So these cases read the real files from disk, and one of them runs the
 * script with a cleaned environment to prove it cannot exit 0.
 */

const packageJsonPath = fileURLToPath(new URL('../../package.json', import.meta.url));
const packageDir = fileURLToPath(new URL('../..', import.meta.url));
const liveConfigPath = fileURLToPath(new URL('../../vitest.live.config.ts', import.meta.url));

const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as {
  scripts?: Record<string, string>;
};
const liveConfig = readFileSync(liveConfigPath, 'utf8');

/** First string literal of `key: 'value'` or `key: ['value', ...]` in the config. */
const configString = (key: string): string | undefined =>
  new RegExp(`${key}\\s*:\\s*\\[?\\s*['"]([^'"]+)['"]`).exec(liveConfig)?.[1];

describe('test:live wiring from package.json to the live config', () => {
  it('the npm script is `vitest run` through vitest.live.config.ts', () => {
    const script = packageJson.scripts?.['test:live'];
    expect(script).toBeDefined();
    // The bug was this exact literal: `vitest run src/__tests__/catalog-live.test.ts`
    // names the file directly, so the config — and its globalSetup guard — never loads.
    expect(script).toContain('vitest.live.config.ts');
    expect(script).toContain('vitest');
    expect(script).not.toContain('catalog-live.test.ts');
  });

  it('the plain `npm test` stays hermetic — it must not load the live config', () => {
    expect(packageJson.scripts?.test).toBeDefined();
    expect(packageJson.scripts?.test).not.toContain('vitest.live.config.ts');
  });

  it('the live config collects the live catalogue and runs a globalSetup', () => {
    expect(configString('include')).toContain('catalog-live.test.ts');
    expect(configString('globalSetup')).toBeDefined();
  });

  it('the globalSetup points at a file that exists and calls the guard', () => {
    const globalSetup = configString('globalSetup');
    expect(globalSetup).toBeDefined();
    const setupPath = fileURLToPath(new URL(globalSetup!, new URL('../../', import.meta.url)));
    expect(existsSync(setupPath)).toBe(true);

    const setupSource = readFileSync(setupPath, 'utf8');
    expect(setupSource).toContain('requireLiveEnv');
  });
});

describe('test:live without a live API cannot exit 0', () => {
  it('fails the run and names the missing variable instead of reporting skips', () => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    // Clean the env the way a mis-wired turbo run would: the variable simply is
    // not there. Anything else (a stray export on this machine) would mask the
    // regression, so the scrub is explicit.
    delete env.RATIONO_LIVE_API_URL;
    delete env.RATIONO_LIVE_USER_ID;

    const run = spawnSync('npm', ['run', 'test:live', '--silent'], {
      cwd: packageDir,
      env,
      encoding: 'utf8',
      timeout: 180_000,
    });

    const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    expect(run.error).toBeUndefined();
    expect(run.status).not.toBe(0);
    // A bare `vitest run <file>` would answer 15 skipped and exit 0 here; the
    // message below is what proves the globalSetup guard actually ran.
    expect(output).toContain('RATIONO_LIVE_API_URL');
    expect(output).toContain('refusing to run');
  }, 200_000);
});
