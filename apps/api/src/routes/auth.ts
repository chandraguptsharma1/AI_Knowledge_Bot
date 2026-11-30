import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, query, queryOne } from '@tkt/database';
import {
  clearLoginFailures,
  loginThrottled,
  noteLoginFailure,
  requireRole,
  SESSION_COOKIE,
  signSession,
  verifyPassword,
  type Role,
} from '../auth.js';

export async function authRoutes(app: FastifyInstance) {
  const secure = process.env.COOKIE_SECURE === 'true';

  app.post('/api/auth/login', async (req, reply) => {
    if (req.headers['x-tkt-request'] !== '1') return reply.code(403).send({ error: 'missing X-TKT-Request header' });
    if (loginThrottled(req.ip)) return reply.code(429).send({ error: 'too many attempts, try again later' });
    const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1).max(200) }).parse(req.body);
    const user = await queryOne<{ id: string; email: string; role: Role; password_hash: string; disabled: boolean }>(
      'SELECT * FROM app_users WHERE email = $1',
      [email.toLowerCase()],
    );
    if (!user || user.disabled || !(await verifyPassword(password, user.password_hash))) {
      noteLoginFailure(req.ip);
      await audit({ actor: 'anonymous', action: 'auth.login_failed', entityType: 'user', entityId: email.toLowerCase(), ip: req.ip });
      return reply.code(401).send({ error: 'invalid credentials' });
    }
    clearLoginFailures(req.ip);
    await query('UPDATE app_users SET last_login_at = now() WHERE id = $1', [user.id]);
    await audit({ actor: `user:${user.id}`, action: 'auth.login', ip: req.ip });
    const session = { id: user.id, email: user.email, role: user.role };
    reply.setCookie(SESSION_COOKIE, signSession(session), {
      httpOnly: true,
      sameSite: 'strict',
      secure,
      path: '/',
      maxAge: 7 * 24 * 3600,
    });
    return { user: session };
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireRole('viewer') }, async (req) => ({ user: req.user }));
}
