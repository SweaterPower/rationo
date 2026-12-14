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

/** Hosts where plain http is the local process itself, never another machine. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '::1' || host === '127.0.0.1' || host.startsWith('127.');
}

/**
 * True when the API URL is safe to send a bearer token to: https anywhere, or
 * plain http only to the loopback interface of the same machine (a local dev
 * API). A bearer on plain http to another host would be readable by anyone on
 * the network path — exactly what R-7.4's external-agent flow must not do.
 */
export function isSecureForBearer(apiUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(apiUrl);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return isLoopbackHost(url.hostname);
  return false;
}

/**
 * Reads configuration from the environment. Throws when authentication is
 * missing entirely, because every `/api/*` route is auth-protected and a server
 * that starts without credentials would advertise tools that always fail.
 *
 * A bearer token is refused over plain http to a non-local host (R-7.4): an
 * agent on another machine must reach the API at `https://<domain>/api`.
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

  if (agentToken && !isSecureForBearer(apiUrl)) {
    throw new Error(
      'Rationo MCP: refusing to send RATIONO_AGENT_TOKEN over plain http to a remote host. ' +
        'Use https://<domain>/api for an external agent.',
    );
  }

  const timeoutMs = Number(env.RATIONO_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Rationo MCP: RATIONO_TIMEOUT_MS must be a positive number.');
  }

  return { apiUrl, userId, agentToken, timeoutMs };
}
