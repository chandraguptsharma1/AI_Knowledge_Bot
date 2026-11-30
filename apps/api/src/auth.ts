import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { query, queryOne, audit } from '@tkt/database';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export type Role = 'owner' | 'editor' | 'viewer';
export interface SessionUser {
  id: string;
  email: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

export const SESSION_COOKIE = 'tkt_session';
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32 || s.startsWith('change-me')) {
    throw new Error('SESSION_SECRET must be set to a random string of at least 32 characters');
  }
  return s;
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scrypt(pw, Buffer.from(saltB64, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

/** Stateless signed token: base64url(payload).hmac */
export function signSession(user: SessionUser): string {
  const payload = Buffer.from(JSON.stringify({ ...user, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  const mac = createHmac('sha256', secret()).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

export function verifySession(token: string | undefined): SessionUser | undefined {
  if (!token) return undefined;
  const [payload, mac] = token.split('.');
  if (!payload || !mac) return undefined;
  const expected = createHmac('sha256', secret()).update(payload).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as SessionUser & { exp: number };
    if (data.exp < Date.now()) return undefined;
    return { id: data.id, email: data.email, role: data.role };
  } catch {
    return undefined;
  }
}

/** Create the owner account on first start if the users table is empty. */
export async function ensureOwner(log: (m: string) => void): Promise<void> {
  const row = await queryOne<{ n: number }>('SELECT count(*)::int AS n FROM app_users');
  if (row && row.n > 0) return;
  const email = process.env.ADMIN_EMAIL;
  const pw = process.env.ADMIN_PASSWORD;
  if (!email || !pw || pw === 'change-me-now' || pw.length < 10) {
    log('[auth] no users exist and ADMIN_EMAIL/ADMIN_PASSWORD (>=10 chars) not configured — login disabled until set');
    return;
  }
  await query('INSERT INTO app_users (email, password_hash, role) VALUES ($1, $2, $3)', [email.toLowerCase(), await hashPassword(pw), 'owner']);
  await audit({ actor: 'system', action: 'user.bootstrap_owner', entityType: 'user', entityId: email });
  log(`[auth] created owner account ${email}`);
}

const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

/** Route guard factory. Mutating requests also need the CSRF header. */
export function requireRole(min: Role) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = verifySession(req.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthenticated' });
    if (RANK[user.role] < RANK[min]) return reply.code(403).send({ error: 'forbidden', required: min });
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-tkt-request'] !== '1') {
      return reply.code(403).send({ error: 'missing X-TKT-Request header' });
    }
    req.user = user;
  };
}

/** Simple in-memory login throttle (per IP). */
const attempts = new Map<string, { count: number; until: number }>();
export function loginThrottled(ip: string): boolean {
  const a = attempts.get(ip);
  return !!a && a.count >= 5 && a.until > Date.now();
}
export function noteLoginFailure(ip: string): void {
  const a = attempts.get(ip);
  if (!a || a.until < Date.now()) attempts.set(ip, { count: 1, until: Date.now() + 15 * 60_000 });
  else a.count++;
}
export function clearLoginFailures(ip: string): void {
  attempts.delete(ip);
}
