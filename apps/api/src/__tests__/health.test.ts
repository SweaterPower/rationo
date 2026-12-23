import { describe, it, expect } from 'vitest';

describe('checkHealth', () => {
  it('is ok when database and Redis are both ready', async () => {
    const { checkHealth } = await import('../utils/health');
    const report = await checkHealth({
      checkDatabase: async () => true,
      checkRedis: () => true,
    });

    expect(report.statusCode).toBe(200);
    expect(report.body.status).toBe('ok');
    expect(report.body.checks).toEqual({ database: 'ok', redis: 'ok' });
  });

  it('degrades without failing when Redis is down but the database is up', async () => {
    const { checkHealth } = await import('../utils/health');
    const report = await checkHealth({
      checkDatabase: async () => true,
      checkRedis: () => false,
    });

    expect(report.statusCode).toBe(200);
    expect(report.body.status).toBe('degraded');
    expect(report.body.checks).toEqual({ database: 'ok', redis: 'unavailable' });
  });

  it('returns 503 unhealthy when the database is unavailable', async () => {
    const { checkHealth } = await import('../utils/health');
    const report = await checkHealth({
      checkDatabase: async () => false,
      checkRedis: () => true,
    });

    expect(report.statusCode).toBe(503);
    expect(report.body.status).toBe('unhealthy');
    expect(report.body.checks).toEqual({ database: 'unavailable', redis: 'ok' });
  });

  it('treats a throwing dependency check as unavailable', async () => {
    const { checkHealth } = await import('../utils/health');
    const report = await checkHealth({
      checkDatabase: async () => {
        throw new Error('db boom');
      },
      checkRedis: () => {
        throw new Error('redis boom');
      },
    });

    expect(report.statusCode).toBe(503);
    expect(report.body.status).toBe('unhealthy');
    expect(report.body.checks).toEqual({ database: 'unavailable', redis: 'unavailable' });
  });
});
