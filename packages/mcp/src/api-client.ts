import type { RationoConfig } from './config.js';

/**
 * Typed failure from the Rationo REST API.
 *
 * `code` follows the mapping in `docs/mcp-strategy.md` §7 so an agent can
 * branch on it without parsing prose. Secrets (auth headers, stack traces) are
 * never copied into the message.
 *
 * `confirmation_required` is the one tool-level code with no REST counterpart:
 * the destructive-tools gate (contract §5) refuses to execute before an
 * explicit human confirmation, and `details.reason` says which step of the
 * preview/confirm flow failed (`missing_preview_id`, `stale_preview`,
 * `preview_mismatch`).
 */
export type RationoErrorCode =
  | 'invalid_params'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'already_exists'
  | 'rate_limited'
  | 'confirmation_required'
  | 'internal_error'
  | 'network_error';

export class RationoApiError extends Error {
  readonly code: RationoErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: RationoErrorCode, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'RationoApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  /** Stable, secret-free shape returned to the agent as tool error content. */
  toToolError(): {
    ok: false;
    error: { code: RationoErrorCode; message: string; status: number; details?: unknown };
  } {
    return {
      ok: false,
      error: {
        code: this.code,
        message: this.message,
        status: this.status,
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }
}

const CODE_BY_STATUS: Record<number, RationoErrorCode> = {
  400: 'invalid_params',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  422: 'invalid_params',
  429: 'rate_limited',
};

function codeForStatus(status: number): RationoErrorCode {
  if (CODE_BY_STATUS[status]) return CODE_BY_STATUS[status];
  if (status >= 500) return 'internal_error';
  return 'invalid_params';
}

interface ErrorEnvelope {
  error?: unknown;
  message?: string;
  current?: unknown;
  your_version?: unknown;
  existing?: unknown;
  retry_after_seconds?: unknown;
  issues?: unknown;
  /** Machine-readable tags (e.g. `details.reason`) that must reach the agent. */
  details?: unknown;
}

/** One field-level validation problem, flattened for the agent. */
export interface FieldIssue {
  /** Dotted path of the offending field, empty for form-level errors. */
  path: string;
  message: string;
}

/**
 * Pull `{issues: [...]}` out of an API error body. The planner routes answer a
 * failed Zod parse with `{success:false, error:{issues:[…], name:'ZodError'}}`,
 * while other routes use `{error: string}` — accept both shapes.
 */
function extractIssues(body: unknown): FieldIssue[] | undefined {
  const envelope = (body ?? {}) as ErrorEnvelope & { error?: { issues?: unknown } };
  const raw = Array.isArray(envelope.issues)
    ? envelope.issues
    : Array.isArray(envelope.error?.issues)
      ? envelope.error.issues
      : undefined;
  if (!raw || raw.length === 0) return undefined;

  const fields: FieldIssue[] = [];
  for (const issue of raw) {
    const item = (issue ?? {}) as { path?: unknown; message?: unknown };
    const path = Array.isArray(item.path) ? item.path.join('.') : '';
    const message =
      typeof item.message === 'string' && item.message ? item.message : 'Invalid value';
    fields.push({ path, message });
  }
  return fields.length > 0 ? fields : undefined;
}

/** The API's own error tag, when it is a plain string rather than an object. */
function errorTag(envelope: ErrorEnvelope): string {
  return typeof envelope.error === 'string' ? envelope.error : '';
}

/** Turn a non-2xx body into a typed error without leaking internals. */
function toApiError(status: number, body: unknown, retryAfter?: string | null): RationoApiError {
  const envelope = (body ?? {}) as ErrorEnvelope;
  const tag = errorTag(envelope);
  const fields = extractIssues(body);
  let code = codeForStatus(status);

  if (status === 409) {
    code = tag === 'duplicate' || tag === 'already_exists' ? 'already_exists' : 'conflict';
  }
  if (status >= 500) code = 'internal_error';

  const detailParts: Record<string, unknown> = {};
  // Machine-readable `details` from the API body (e.g. `reason: cell_occupied`)
  // travels to the agent unchanged; known keys above win on collision.
  if (
    envelope.details &&
    typeof envelope.details === 'object' &&
    !Array.isArray(envelope.details)
  ) {
    Object.assign(detailParts, envelope.details);
  }
  if (envelope.current !== undefined) detailParts.current = envelope.current;
  if (envelope.your_version !== undefined) detailParts.your_version = envelope.your_version;
  if (envelope.existing !== undefined) detailParts.existing = envelope.existing;
  if (fields !== undefined) detailParts.fields = fields;
  const retryAfterSeconds =
    envelope.retry_after_seconds ?? (retryAfter ? Number(retryAfter) : undefined);
  if (retryAfterSeconds !== undefined && !Number.isNaN(Number(retryAfterSeconds))) {
    detailParts.retry_after_seconds = Number(retryAfterSeconds);
  }

  // A 5xx body may carry internals (SQL, driver messages): never forward it.
  let message: string;
  if (status >= 500) {
    message = 'Rationo backend error. Try again in a moment.';
  } else if (status === 401) {
    // Contract §12: a 401 is not retryable — the caller must re-authenticate.
    message =
      'Rationo auth is missing or invalid: re-authenticate (set RATIONO_AGENT_TOKEN). Do not retry.';
  } else if (code === 'invalid_params' && fields !== undefined) {
    const described = fields
      .map((field) => (field.path ? `${field.path}: ${field.message}` : field.message))
      .join('; ');
    message = `Rationo rejected the arguments — ${described}`;
  } else {
    message =
      [envelope.message, tag].filter((part) => typeof part === 'string' && part).join(' — ') ||
      `Rationo API responded with HTTP ${status}.`;
  }

  return new RationoApiError(
    code,
    message,
    status,
    Object.keys(detailParts).length > 0 ? detailParts : undefined,
  );
}

export interface RationoClientOptions extends RationoConfig {
  /** Injectable for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

/** Per-call request options that must not leak into tool arguments. */
export interface RequestOptions {
  /** JSON body for POST/PATCH. Serialized by the client, never by the caller. */
  body?: unknown;
  /** Optimistic-concurrency token; sent as `If-Match: <n>` (contract §4). */
  version?: number;
  /**
   * Retry key from the agent; sent as `Idempotency-Key: <uuid>` (contract §6).
   * The API replays the stored response for a repeated key instead of running
   * the mutation twice.
   */
  idempotencyKey?: string;
}

interface ApiEnvelope<T> {
  success?: boolean;
  data?: T;
  [key: string]: unknown;
}

/**
 * Minimal REST client.
 *
 * Deliberately knows nothing about domain rules: it builds a URL, attaches the
 * credentials from configuration, and unwraps `{success, data}`.
 */
export class RationoApiClient {
  private readonly config: RationoConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(options: RationoClientOptions) {
    const { fetchImpl, ...config } = options;
    this.config = config;
    this.fetchImpl = fetchImpl ?? fetch;
  }

  async get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  async post<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    const { idempotencyKey } = options;
    return this.request<T>('POST', path, { body, idempotencyKey });
  }

  async patch<T>(
    path: string,
    body?: unknown,
    version?: number,
    options: RequestOptions = {},
  ): Promise<T> {
    const { idempotencyKey } = options;
    return this.request<T>('PATCH', path, { body, version, idempotencyKey });
  }

  async delete<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { idempotencyKey } = options;
    return this.request<T>('DELETE', path, { idempotencyKey });
  }

  private async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const url = `${this.config.apiUrl}${path}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.config.agentToken) headers.Authorization = `Bearer ${this.config.agentToken}`;
    // Dev-mode identity is only sent when no bearer is configured.
    if (!this.config.agentToken && this.config.userId) headers['X-User-Id'] = this.config.userId;
    if (options.version !== undefined) headers['If-Match'] = String(options.version);
    if (options.idempotencyKey !== undefined) headers['Idempotency-Key'] = options.idempotencyKey;

    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    init.signal = controller.signal;

    let response: Response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      const reason = controller.signal.aborted
        ? `Rationo API did not respond within ${this.config.timeoutMs}ms.`
        : 'Rationo API is unreachable.';
      throw new RationoApiError('network_error', reason, 0, {
        cause: error instanceof Error ? error.name : 'unknown',
        url: path,
        method,
      });
    } finally {
      clearTimeout(timer);
    }

    const raw = await response.text();
    let body: unknown = undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = { message: raw.slice(0, 200) };
      }
    }

    if (!response.ok) {
      throw toApiError(response.status, body, response.headers.get('Retry-After'));
    }

    // A successful mutation may legitimately return an empty body.
    if (raw === '') return undefined as T;

    const envelope = (body ?? {}) as ApiEnvelope<T>;
    if (envelope.data === undefined) {
      throw new RationoApiError(
        'internal_error',
        'Rationo API returned an unexpected response shape.',
        response.status,
        { url: path },
      );
    }
    return envelope.data;
  }
}
