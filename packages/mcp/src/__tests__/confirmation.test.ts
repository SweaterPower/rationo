import { describe, expect, it } from 'vitest';
import { RationoApiError } from '../api-client.js';
import { ConfirmationGate, PREVIEW_TTL_MS, type PreviewPayload } from '../confirmation.js';

const preview: PreviewPayload = {
  operation: 'delete_recipe',
  affected_count: 1,
  items: [{ id: 'r1', title: 'Oatmeal' }],
  warning: 'Soft delete.',
};

function expectRefusal(fn: () => void, reason: string): void {
  try {
    fn();
    expect.unreachable('consume should have thrown');
  } catch (error) {
    expect(error).toBeInstanceOf(RationoApiError);
    const apiError = error as RationoApiError;
    expect(apiError.code).toBe('confirmation_required');
    expect(apiError.details).toMatchObject({ reason });
  }
}

describe('confirmation gate', () => {
  it('consumes an issued preview id exactly once', () => {
    const gate = new ConfirmationGate();
    const previewId = gate.issue(preview);

    expect(() => gate.consume(previewId, 'delete_recipe')).not.toThrow();
    // A replay is refused — the human confirmed one execution, not two.
    expectRefusal(() => gate.consume(previewId, 'delete_recipe'), 'stale_preview');
  });

  it('refuses a missing preview id', () => {
    const gate = new ConfirmationGate();
    expectRefusal(() => gate.consume(undefined, 'delete_recipe'), 'missing_preview_id');
  });

  it('refuses unknown ids', () => {
    const gate = new ConfirmationGate();
    expectRefusal(
      () => gate.consume('8a1c6f2e-0f3b-4c1e-9a55-9d1c7d1e2b3a', 'delete_recipe'),
      'stale_preview',
    );
  });

  it('refuses a preview id issued for another operation', () => {
    const gate = new ConfirmationGate();
    const previewId = gate.issue(preview);
    expectRefusal(() => gate.consume(previewId, 'delete_meal_plan'), 'preview_mismatch');
  });

  it('expires previews after the TTL', () => {
    let now = 1_000_000;
    const gate = new ConfirmationGate({ now: () => now });
    const previewId = gate.issue(preview);

    now += PREVIEW_TTL_MS - 1;
    expect(() => gate.consume(previewId, 'delete_recipe')).not.toThrow();

    const second = gate.issue(preview);
    now += PREVIEW_TTL_MS + 1;
    expectRefusal(() => gate.consume(second, 'delete_recipe'), 'stale_preview');
  });

  it('honours a custom TTL', () => {
    let now = 0;
    const gate = new ConfirmationGate({ now: () => now, ttlMs: 5000 });
    const previewId = gate.issue(preview);
    now = 5001;
    expectRefusal(() => gate.consume(previewId, 'delete_recipe'), 'stale_preview');
  });

  it('issues unique ids per preview', () => {
    const gate = new ConfirmationGate();
    const ids = new Set([gate.issue(preview), gate.issue(preview), gate.issue(preview)]);
    expect(ids.size).toBe(3);
  });
});
