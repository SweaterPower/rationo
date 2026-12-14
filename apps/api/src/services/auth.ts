import { getDb } from '@rationo/database';
import { users } from '@rationo/database';
import { eq } from 'drizzle-orm';
import { hashPassword, hasPasswordHash, verifyPassword } from './password.js';

/** Shortest password we accept on login. Enforced where passwords are set. */
export const MIN_PASSWORD_LENGTH = 8;

export interface LoginUser {
  id: string;
  email: string;
  name: string | null;
}

/**
 * Password login for the browser UI (`docs/architecture.md` §10, web session row).
 *
 * Deliberately small: one lookup by email, one constant-time hash comparison,
 * and a generic `null` for every failure (unknown email, no password set, wrong
 * password) so the endpoint cannot be used to enumerate accounts. Brute-force
 * protection lives in the login route (middleware/login-throttle.ts, R-7.3):
 * it keys on IP+email and counts the attempt before this comparison runs.
 */
export class AuthService {
  /** Verifies email + password. Returns the user or `null`. Never throws on bad input. */
  async verifyLogin(email: string, password: string): Promise<LoginUser | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized || !password) return null;

    const db = getDb();
    const [row] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.email, normalized));

    if (!row || !hasPasswordHash(row.passwordHash)) return null;
    const ok = await verifyPassword(password, row.passwordHash);
    if (!ok) return null;
    return { id: row.id, email: row.email, name: row.name };
  }

  /** Looks a user up by id (session → current user). `null` when the row is gone. */
  async findById(userId: string): Promise<LoginUser | null> {
    const db = getDb();
    const [row] = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, userId));
    return row ?? null;
  }

  /**
   * Sets (or replaces) a user password. Used by the CLI bootstrap in
   * `scripts/` and by tests; the UI has no sign-up flow in a one-user deployment.
   */
  async setPassword(userId: string, password: string): Promise<void> {
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    const db = getDb();
    const passwordHash = await hashPassword(password);
    const updated = await db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (updated.length === 0) {
      throw new Error(`No user with id ${userId}`);
    }
  }

  /** Creates a local user with a password (first-run bootstrap). */
  async createUser(email: string, password: string, name?: string): Promise<LoginUser> {
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    const db = getDb();
    const passwordHash = await hashPassword(password);
    const [row] = await db
      .insert(users)
      .values({ email: email.trim().toLowerCase(), name: name ?? 'Local User', passwordHash })
      .returning({ id: users.id, email: users.email, name: users.name });
    return row!;
  }
}
