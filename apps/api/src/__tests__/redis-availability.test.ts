import { describe, it, expect, beforeEach, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  instances: [] as any[],
  mode: 'fail' as 'fail' | 'ready',
}));

vi.mock('ioredis', async () => {
  const { EventEmitter } = await import('node:events');
  class FakeRedis extends EventEmitter {
    options: any;
    status = 'wait';
    constructor(_url: string, options: any) {
      super();
      this.options = options;
      fake.instances.push(this);
    }
    async connect() {
      if (fake.mode === 'ready') {
        this.status = 'ready';
        this.emit('ready');
        return;
      }
      this.status = 'connecting';
      this.emit('error', new Error('connect ECONNREFUSED'));
      this.status = 'reconnecting';
      throw new Error('Connection is closed.');
    }
    disconnect() {
      this.status = 'end';
    }
    quit() {
      return Promise.resolve('OK');
    }
  }
  return { default: FakeRedis };
});

vi.mock('../middleware/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe('Redis availability state', () => {
  beforeEach(() => {
    vi.resetModules();
    fake.instances = [];
    fake.mode = 'fail';
  });

  it('keeps reconnecting with a capped backoff instead of giving up', async () => {
    const { getRedis } = await import('../utils/cache');
    const client = getRedis();
    expect(client.options.enableOfflineQueue).toBe(false);
    const strategy = client.options.retryStrategy;
    expect(typeof strategy).toBe('function');
    if (!strategy) return;
    expect(strategy(1)).toBeGreaterThan(0);
    expect(strategy(3)).toBeGreaterThan(0);
    expect(strategy(4)).not.toBeNull();
    expect(strategy(1000)).toBe(2000);
  });

  it('reports false when Redis is down at startup and leaves the client reconnecting', async () => {
    fake.mode = 'fail';
    const { connectRedis, isRedisReady, getRedis } = await import('../utils/cache');

    const ready = await connectRedis();

    expect(ready).toBe(false);
    expect(isRedisReady()).toBe(false);
    expect(getRedis().status).toBe('reconnecting');
  });

  it('reports true only after the client is actually ready', async () => {
    fake.mode = 'ready';
    const { connectRedis, isRedisReady } = await import('../utils/cache');

    const ready = await connectRedis();

    expect(ready).toBe(true);
    expect(isRedisReady()).toBe(true);
  });

  it('notifies when Redis recovers after a failed startup', async () => {
    fake.mode = 'fail';
    const { connectRedis, getRedis, isRedisReady, whenRedisReady } = await import('../utils/cache');
    await connectRedis();
    expect(isRedisReady()).toBe(false);

    let calls = 0;
    whenRedisReady(() => {
      calls++;
    });
    expect(calls).toBe(0);

    const client = getRedis();
    client.status = 'ready';
    client.emit('ready');

    expect(calls).toBe(1);
    expect(isRedisReady()).toBe(true);
  });
});
