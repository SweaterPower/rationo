/**
 * Runtime configuration for the stdio server.
 *
 * Secrets never come from tool arguments: the process reads them once from the
 * environment and folds them into every outgoing request (contract §2). The
 * agent only ever sees tool arguments.
 */
export interface RationoConfig {
  /** Base URL of the Rationo REST API, without the `/api` suffix trimmed. */
  apiUrl: string;
  /** Dev-mode identity header (`X-User-Id`), used while R-3.2 is not landed. */
  userId?: string;
  /** Agent bearer (`Authorization: Bearer …`), owned by R-3.2. */
  agentToken?: string;
  /** Per-request timeout in milliseconds. */
  timeoutMs: number;
}

const DEFAULT_API_URL = 'http://localhost:3001';
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Reads configuration from the environment. Throws when authentication is
 * missing entirely, because every `/api/*` route is auth-protected and a server
 * that starts without credentials would advertise tools that always fail.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): RationoConfig {
  const apiUrl = (env.RATIONO_API_URL ?? DEFAULT_API_URL).replace(/\/+$/, '');
  const userId = env.RATIONO_USER_ID?.trim() || undefined;
  const agentToken = env.RATIONO_AGENT_TOKEN?.trim() || undefined;

  if (!userId && !agentToken) {
    throw new Error(
      'Rationo MCP: set RATIONO_USER_ID (dev) or RATIONO_AGENT_TOKEN (bearer) before starting.',
    );
  }

  const timeoutMs = Number(env.RATIONO_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Rationo MCP: RATIONO_TIMEOUT_MS must be a positive number.');
  }

  return { apiUrl, userId, agentToken, timeoutMs };
}
