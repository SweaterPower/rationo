import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { hashPassword, verifyPassword } from '../services/password';

// The operator creates (or resets) the owner password with
// `scripts/create-user.mjs`, which runs in the production image where there is
// no tsx and apps/api source is compiled away. It therefore carries its own copy
// of the hash format — this test is what keeps that copy honest: a hash written
// by the script has to verify in the API login path, and the other way round.
//
// Loading the script must not run it: its `main()` needs an email and reads
// stdin, so the import below would throw if the two ever got tangled.
const require = createRequire(import.meta.url);
const script = require('../../../../scripts/create-user.mjs') as {
  hashPassword: (password: string) => Promise<string>;
  verifyPassword: (password: string, stored: string) => Promise<boolean>;
  resolveDatabaseUrl: (env: Record<string, string | undefined>) => string;
};

describe('scripts/create-user.mjs', () => {
  it('exports the hashing helpers without running the CLI', () => {
    expect(typeof script.hashPassword).toBe('function');
    expect(typeof script.verifyPassword).toBe('function');
  });

  it('writes a hash the API login path accepts', async () => {
    const stored = await script.hashPassword('correct horse battery');
    expect(stored).toMatch(/^scrypt\$\d+\$\d+\$\d+\$[\w-]+\$[\w-]+$/);
    await expect(verifyPassword('correct horse battery', stored)).resolves.toBe(true);
    await expect(verifyPassword('wrong horse battery', stored)).resolves.toBe(false);
  });

  it('reads a hash written by the API', async () => {
    const stored = await hashPassword('correct horse battery');
    await expect(script.verifyPassword('correct horse battery', stored)).resolves.toBe(true);
    await expect(script.verifyPassword('wrong horse battery', stored)).resolves.toBe(false);
  });

  it('uses a fresh salt per password, so equal passwords differ on disk', async () => {
    const a = await script.hashPassword('same password');
    const b = await script.hashPassword('same password');
    expect(a).not.toBe(b);
  });

  it('rejects a malformed stored value instead of throwing', async () => {
    await expect(script.verifyPassword('x', 'not-a-hash')).resolves.toBe(false);
    await expect(script.verifyPassword('x', 'scrypt$1$2$3$4$5$6')).resolves.toBe(false);
  });

  it('builds DATABASE_URL from POSTGRES_* when the explicit one is missing', () => {
    expect(
      script.resolveDatabaseUrl({
        DATABASE_URL: '',
        POSTGRES_USER: 'rationo',
        POSTGRES_PASSWORD: 'p/ass',
        POSTGRES_DB: 'rationo',
        POSTGRES_HOST: 'postgres',
        POSTGRES_PORT: '5432',
      }),
    ).toBe('postgres://rationo:p%2Fass@postgres:5432/rationo');
  });

  it('keeps an explicit DATABASE_URL and fails without POSTGRES_PASSWORD', () => {
    expect(script.resolveDatabaseUrl({ DATABASE_URL: 'postgres://u:p@db/x' })).toBe(
      'postgres://u:p@db/x',
    );
    expect(script.resolveDatabaseUrl({ DATABASE_URL: '', POSTGRES_PASSWORD: '' })).toBe('');
  });
});
