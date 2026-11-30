import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool, migrate, query } from '@tkt/database';
import { closeQueues, closeSharedRedis } from '@tkt/queue-sdk';
import { buildApp } from '../../apps/api/src/app.js';
import { hashPassword } from '../../apps/api/src/auth.js';

type App = Awaited<ReturnType<typeof buildApp>>;
let app: App;
const OWNER = { email: 'test-owner@tkt.local', password: 'test-owner-password-123' };
const VIEWER = { email: 'test-viewer@tkt.local', password: 'test-viewer-password-123' };

async function login(u: { email: string; password: string }) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-tkt-request': '1' }, payload: u });
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((c) => c.name === 'tkt_session')!;
  expect(cookie.httpOnly).toBe(true);
  return `tkt_session=${cookie.value}`;
}

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent';
  await migrate(() => undefined);
  await query(`DELETE FROM app_users WHERE email LIKE 'test-%@tkt.local'`);
  await query('INSERT INTO app_users (email, password_hash, role) VALUES ($1,$2,$3),($4,$5,$6)', [
    OWNER.email, await hashPassword(OWNER.password), 'owner',
    VIEWER.email, await hashPassword(VIEWER.password), 'viewer',
  ]);
  app = await buildApp();
});

afterAll(async () => {
  await query(`DELETE FROM productions WHERE title LIKE 'TEST:%'`);
  await query(`DELETE FROM audit_log WHERE actor IN (SELECT 'user:' || id FROM app_users WHERE email LIKE 'test-%@tkt.local')`);
  await query(`DELETE FROM app_users WHERE email LIKE 'test-%@tkt.local'`);
  await app.close();
  await closeQueues();
  await closeSharedRedis();
  await closePool();
});

describe('API', () => {
  it('health is public and reports dependencies', async () => {
    const res = await app.inject({ url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().checks.postgres.ok).toBe(true);
    expect(res.json().checks.redis.ok).toBe(true);
  });

  it('rejects unauthenticated access and bad passwords', async () => {
    expect((await app.inject({ url: '/api/dashboard/summary' })).statusCode).toBe(401);
    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-tkt-request': '1' }, payload: { email: OWNER.email, password: 'wrong' } });
    expect(bad.statusCode).toBe(401);
  });

  it('rejects forged session cookies', async () => {
    const res = await app.inject({ url: '/api/auth/me', headers: { cookie: 'tkt_session=eyJpZCI6IngiLCJyb2xlIjoib3duZXIifQ.forged' } });
    expect(res.statusCode).toBe(401);
  });

  it('serves the dashboard summary and bot list to a logged-in user', async () => {
    const cookie = await login(OWNER);
    const sum = await app.inject({ url: '/api/dashboard/summary', headers: { cookie } });
    expect(sum.statusCode).toBe(200);
    expect(sum.json()).toHaveProperty('productions.total');
    const bots = await app.inject({ url: '/api/bots', headers: { cookie } });
    expect(bots.json()).toHaveLength(21); // 20 departments + diagnostics
  });

  it('requires the CSRF header on mutations', async () => {
    const cookie = await login(OWNER);
    const res = await app.inject({ method: 'POST', url: '/api/productions', headers: { cookie }, payload: { title: 'TEST: csrf' } });
    expect(res.statusCode).toBe(403);
  });

  it('enforces roles: viewers cannot mutate', async () => {
    const cookie = await login(VIEWER);
    const res = await app.inject({ method: 'POST', url: '/api/productions', headers: { cookie, 'x-tkt-request': '1' }, payload: { title: 'TEST: viewer' } });
    expect(res.statusCode).toBe(403);
    const set = await app.inject({ method: 'PUT', url: '/api/settings/budget.daily_usd', headers: { cookie, 'x-tkt-request': '1' }, payload: { value: 99 } });
    expect(set.statusCode).toBe(403);
  });

  it('creates, pauses, resumes and cancels a production with an audit trail', async () => {
    const cookie = await login(OWNER);
    const h = { cookie, 'x-tkt-request': '1' };
    const created = await app.inject({ method: 'POST', url: '/api/productions', headers: h, payload: { title: 'TEST: lifecycle' } });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    expect((await app.inject({ method: 'POST', url: `/api/productions/${id}/pause`, headers: h, payload: {} })).json().state).toBe('PAUSED');
    expect((await app.inject({ method: 'POST', url: `/api/productions/${id}/resume`, headers: h, payload: {} })).json().production.state).toBe('DISCOVERED');
    expect((await app.inject({ method: 'POST', url: `/api/productions/${id}/cancel`, headers: h, payload: {} })).json().state).toBe('CANCELLED');
    // Terminal: cannot resume a cancelled production.
    expect((await app.inject({ method: 'POST', url: `/api/productions/${id}/resume`, headers: h, payload: {} })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/api/productions/${id}/bogus`, headers: h, payload: {} })).statusCode).toBe(404);
    const detail = (await app.inject({ url: `/api/productions/${id}`, headers: { cookie } })).json();
    expect(detail.transitions.map((t: { to_state: string }) => t.to_state)).toEqual(['DISCOVERED', 'PAUSED', 'DISCOVERED', 'CANCELLED']);
  });

  it('validates request bodies', async () => {
    const cookie = await login(OWNER);
    const res = await app.inject({ method: 'POST', url: '/api/productions', headers: { cookie, 'x-tkt-request': '1' }, payload: { title: 'x' } });
    expect(res.statusCode).toBe(400);
  });
});
