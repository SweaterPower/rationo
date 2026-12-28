import { getDb, users } from '@rationo/database';
import { eq } from 'drizzle-orm';
import { hashPassword, hasPasswordHash, verifyPassword } from './password.js';

/** Shortest password we accept on login. Enforced where passwords are set. */
export const MIN_PASSWORD_LENGTH = 8;

export interface LoginUser {
  id: string;
  email: string;
  name: string | null;
}

export interface VerifiedLogin {
  user: LoginUser;
  /** Current users.session_version, embedded in the session token (R-9.9). */
  sessionVersion: number;
}

/**
 * Reads a user's current session version. null means the user row is gone.
 * Missing/legacy rows default to 0, matching the token default.
 */
export async function currentSessionVersion(userId: string): Promise<number | null> {
  const db = getDb();
  const [row] = await db
    .select({ sessionVersion: users.sessionVersion })
    .from(users)
    .where(eq(users.id, userId));
  if (!row) return null;
  return row.sessionVersion ?? 0;
}

/**
 * Bumps users.session_version: every existing session cookie and route check
 * compares the token's sv with this value, so old tokens stop working.
 */
export async function revokeUserSessions(userId: string): Promise<boolean> {
  const current = await currentSessionVersion(userId);
  if (current === null) return false;
  const db = getDb();
  await db
    .update(users)
    .set({ sessionVersion: current + 1, updatedAt: new Date() })
    .where(eq(users.id, userId));
  return true;
}

/**
 * Password login for the browser UI (docs/architecture.md §10, web session row).
 *
 * Deliberately small: one lookup by email, one constant-time hash comparison,
 * and a generic null for every failure (unknown email, no password set, wrong
 * password) so the endpoint cannot be used to enumerate accounts. Brute-force
 * protection lives in the login route (middleware/login-throttle.ts, R-7.3):
 * it keys on IP+email and counts the attempt before this comparison runs.
 */
export class AuthService {
  /** Verifies email + password. Returns the user + session version, or null. */
  async verifyLogin(email: string, password: string): Promise<VerifiedLogin | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized || !password) return null;

    const db = getDb();
    const [row] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        passwordHash: users.passwordHash,
        sessionVersion: users.sessionVersion,
      })
      .from(users)
      .where(eq(users.email, normalized));

    if (!row || !hasPasswordHash(row.passwordHash)) return null;
    const ok = await verifyPassword(password, row.passwordHash);
    if (!ok) return null;
    return {
      user: { id: row.id, email: row.email, name: row.name },
      sessionVersion: row.sessionVersion ?? 0,
    };
  }

  /** Looks a user up by id (session → current user). null when the row is gone. */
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
   * scripts/ and by tests; the UI has no sign-up flow in a one-user
   * deployment. Bumps session_version so stolen/old sessions die (R-9.9).
   */
  async setPassword(userId: string, password: string): Promise<void> {
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error('Password must be at least ' + MIN_PASSWORD_LENGTH + ' characters');
    }
    const db = getDb();
    const passwordHash = await hashPassword(password);
    const updated = await db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (updated.length === 0) {
      throw new Error('No user with id ' + userId);
    }
    await revokeUserSessions(userId);
  }

  /** Creates a local user with a password (first-run bootstrap). */
  async createUser(email: string, password: string, name?: string): Promise<LoginUser> {
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error('Password must be at least ' + MIN_PASSWORD_LENGTH + ' characters');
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
