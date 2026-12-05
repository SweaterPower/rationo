import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R-C4: the "Recently deleted" view is built on two client calls —
 * `GET /planner/plans?includeDeleted=1` and `POST /planner/plans/{id}/restore`.
 *
 * The page itself is a thin layer over these, so the client is where the
 * behaviour lives and where it is worth pinning: the flag is actually sent, only
 * soft-deleted rows reach the view, the newest deletion comes first, and a
 * restore failure is surfaced instead of looking like success.
 */

const requestJson = vi.fn();

vi.mock('@/lib/http', () => ({
  requestJson: (...args: unknown[]) => requestJson(...args),
  DEFAULT_DEV_USER_ID: '00000000-0000-4000-a000-000000000001',
}));

async function loadClient() {
  const mod = await import('@/lib/planner-api');
  return mod.plannerApi;
}

const deleted = (id: string, deletedAt: string) => ({
  id,
  title: id,
  startDate: '2026-01-01',
  endDate: '2026-01-07',
  status: 'active',
  deletedAt,
});

const live = (id: string) => ({
  id,
  title: id,
  startDate: '2026-02-01',
  endDate: '2026-02-07',
  status: 'active',
  deletedAt: null,
});

beforeEach(() => {
  requestJson.mockReset();
});

describe('PlannerClient — Recently deleted', () => {
  it('asks the API with the opt-in flag', async () => {
    requestJson.mockResolvedValue({ success: true, data: [] });
    const api = await loadClient();

    await api.listDeletedPlans();

    expect(requestJson).toHaveBeenCalledTimes(1);
    const opts = requestJson.mock.calls[0]![0] as any;
    expect(opts.method).toBe('GET');
    expect(opts.path).toBe('/planner/plans?includeDeleted=1');
  });

  it('keeps only soft-deleted plans, newest deletion first', async () => {
    requestJson.mockResolvedValue({
      success: true,
      data: [
        live('live-1'),
        deleted('old', '2026-01-02T10:00:00.000Z'),
        deleted('new', '2026-03-04T10:00:00.000Z'),
      ],
    });
    const api = await loadClient();

    const res = await api.listDeletedPlans();

    expect(res.success).toBe(true);
    expect(res.data!.map((p) => p.id)).toEqual(['new', 'old']);
  });

  it('propagates an API error instead of pretending the list is empty', async () => {
    requestJson.mockResolvedValue({ success: false, error: 'Network error: boom' });
    const api = await loadClient();

    const res = await api.listDeletedPlans();

    expect(res).toEqual({ success: false, error: 'Network error: boom' });
  });

  it('restore posts to the restore route of that plan', async () => {
    requestJson.mockResolvedValue({ success: true, data: { id: 'plan-9' } });
    const api = await loadClient();

    const res = await api.restorePlan('plan-9');

    expect(res.success).toBe(true);
    const opts = requestJson.mock.calls[0]![0] as any;
    expect(opts.method).toBe('POST');
    expect(opts.path).toBe('/planner/plans/plan-9/restore');
  });

  it('a failed restore is reported as a failure', async () => {
    requestJson.mockResolvedValue({ success: false, error: 'Meal plan not found' });
    const api = await loadClient();

    const res = await api.restorePlan('missing');

    expect(res.success).toBe(false);
    expect(res.error).toBe('Meal plan not found');
  });

  it('the plain plan list still has no flag — old behaviour untouched', async () => {
    requestJson.mockResolvedValue({ success: true, data: [live('live-1')] });
    const api = await loadClient();

    await api.listPlans();

    const opts = requestJson.mock.calls[0]![0] as any;
    expect(opts.path).toBe('/planner/plans');
  });
});
