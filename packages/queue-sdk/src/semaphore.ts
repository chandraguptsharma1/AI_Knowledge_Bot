import type { Redis } from 'ioredis';
import { keys } from './connection.js';

/**
 * Distributed counting semaphore with leases (Redis sorted set scored by
 * expiry). Used for cross-process resource budgets, e.g. "at most 2 CPU-heavy
 * jobs across ALL render/media bots". Expired leases (crashed holders) are
 * reclaimed automatically.
 */
const ACQUIRE = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local holder = ARGV[3]
local expires = tonumber(ARGV[4])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
if redis.call('ZSCORE', key, holder) then
  redis.call('ZADD', key, expires, holder)
  return 1
end
if redis.call('ZCARD', key) < limit then
  redis.call('ZADD', key, expires, holder)
  return 1
end
return 0
`;

export class ResourceSemaphore {
  constructor(
    private readonly redis: Redis,
    readonly resource: string,
    private readonly leaseMs = 60_000,
  ) {}

  async tryAcquire(holder: string, limit: number): Promise<boolean> {
    const now = Date.now();
    const ok = await this.redis.eval(ACQUIRE, 1, keys.semaphore(this.resource), now, limit, holder, now + this.leaseMs);
    return ok === 1;
  }

  /** Extend lease while a long job is still running. */
  async renew(holder: string): Promise<void> {
    await this.redis.zadd(keys.semaphore(this.resource), 'XX', Date.now() + this.leaseMs, holder);
  }

  async release(holder: string): Promise<void> {
    await this.redis.zrem(keys.semaphore(this.resource), holder);
  }

  async inUse(): Promise<number> {
    await this.redis.zremrangebyscore(keys.semaphore(this.resource), '-inf', Date.now());
    return this.redis.zcard(keys.semaphore(this.resource));
  }
}
