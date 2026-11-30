import { randomUUID } from 'node:crypto';
import { RationoApiError } from './api-client.js';

/**
 * Confirmation gate for destructive tools (contract §5).
 *
 * The REST API has no `*-preview` endpoints yet (they are specified in
 * `docs/llm-agent-contract.md` §5 but live outside this package's scope), so
 * the gate is enforced here in the MCP layer: a destructive tool call without a
 * `previewId` never mutates anything — it reads the affected entities and
 * returns a preview. Only after the human explicitly confirms does the agent
 * call the tool again with the issued `previewId`.
 *
 * Previews are single-use and expire after {@link PREVIEW_TTL_MS}: a preview id
 * cannot be replayed once consumed or stale (contract §5: "a stale preview
 * cannot be replayed"). Every id is also bound to an argument fingerprint
 * (tool name + the ids of the entities the preview showed), so confirming
 * "delete Овсянка" can never authorize deleting a different recipe — the
 * human approves exactly what they were shown. The store is in-memory on
 * purpose — the stdio server is one process, and a restart simply forces a
 * fresh preview.
 */

/** How long an issued preview stays valid. */
export const PREVIEW_TTL_MS = 10 * 60 * 1000;

/** One entity the operation will affect (contract §5 preview shape). */
export interface PreviewItem {
  id: string;
  title: string;
}

/**
 * What the agent must show the human before a destructive call
 * (contract §5 "Preview response shape").
 */
export interface PreviewPayload {
  /** Tool name, e.g. `delete_recipe`. */
  operation: string;
  /** Number of entities the operation affects. */
  affected_count: number;
  /** The affected entities themselves (may be capped for readability). */
  items: PreviewItem[];
  /** ISO timestamp until which the change can be undone, when the API offers restore. */
  recoverable_until?: string;
  /** Human-readable consequence statement. */
  warning: string;
}

interface PendingPreview {
  operation: string;
  /** Fingerprint of the arguments the preview was built for (tool + entity ids). */
  target: string;
  issuedAt: number;
}

export interface ConfirmationGateOptions {
  /** Injectable clock for tests; defaults to `Date.now`. */
  now?: () => number;
  /** Preview lifetime; defaults to {@link PREVIEW_TTL_MS}. */
  ttlMs?: number;
}

export class ConfirmationGate {
  private readonly pending = new Map<string, PendingPreview>();
  private readonly now: () => number;
  private readonly ttlMs: number;

  constructor(options: ConfirmationGateOptions = {}) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? PREVIEW_TTL_MS;
  }

  /**
   * Records a preview and returns its single-use id. The id is what the agent
   * passes back after the human said `yes` / `подтверждаю`. `target` binds the
   * id to the exact arguments the preview described, so it cannot be redeemed
   * against another entity.
   */
  issue(preview: PreviewPayload, target: string): string {
    this.sweep();
    const previewId = randomUUID();
    this.pending.set(previewId, { operation: preview.operation, target, issuedAt: this.now() });
    return previewId;
  }

  /**
   * Validates and consumes a preview id for `operation` + `target`. Throws a
   * typed `confirmation_required` error when the id is missing, unknown,
   * expired, already used, or issued for a different operation or a different
   * target — in every one of those cases nothing is executed and a fresh
   * preview is required.
   */
  consume(previewId: string | undefined, operation: string, target: string): void {
    this.sweep();

    if (previewId === undefined) {
      throw this.refusal(
        'missing_preview_id',
        'Destructive operation was not executed: no previewId. Call the tool once without ' +
          'previewId to get a preview, show it to the human, and only after an explicit ' +
          '"yes" / "подтверждаю" call again with the previewId.',
      );
    }

    const entry = this.pending.get(previewId);
    if (!entry) {
      throw this.refusal(
        'stale_preview',
        'Destructive operation was not executed: this previewId is unknown, already used or ' +
          'expired (previews are single-use and expire in 10 minutes). Get a fresh preview ' +
          'and confirm again.',
      );
    }
    if (entry.operation !== operation) {
      throw this.refusal(
        'preview_mismatch',
        `Destructive operation was not executed: previewId was issued for "${entry.operation}", ` +
          `not for "${operation}". Get a fresh preview and confirm again.`,
      );
    }
    if (entry.target !== target) {
      throw this.refusal(
        'target_mismatch',
        'Destructive operation was not executed: this previewId was issued for other ' +
          'arguments (a different entity or plan). The human confirmed only what the ' +
          'preview showed. Get a fresh preview for these arguments and confirm again.',
      );
    }

    this.pending.delete(previewId);
  }

  private refusal(reason: string, message: string): RationoApiError {
    return new RationoApiError('confirmation_required', message, 0, {
      reason,
      instruction:
        'Show the preview to the human and wait for an explicit "yes" / "подтверждаю" ' +
        'before calling this tool again with previewId. Never guess confirmation.',
    });
  }

  private sweep(): void {
    const cutoff = this.now() - this.ttlMs;
    for (const [id, entry] of this.pending) {
      if (entry.issuedAt < cutoff) this.pending.delete(id);
    }
  }
}
