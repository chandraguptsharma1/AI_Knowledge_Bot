import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { z } from 'zod';
import { loadEnv, TransitionError } from '@tkt/database';
import { BackpressureError } from '@tkt/queue-sdk';
import { authRoutes } from './routes/auth.js';
import { systemRoutes } from './routes/system.js';
import { productionRoutes } from './routes/productions.js';
import { topicRoutes } from './routes/topics.js';
import { mediaRoutes } from './routes/media.js';
import { intelligenceRoutes } from './routes/intelligence.js';

export async function buildApp() {
  loadEnv();
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    bodyLimit: 1024 * 1024,
    trustProxy: process.env.TRUST_PROXY === 'true',
  });
  await app.register(cookie);

  // Security headers. The API returns JSON only.
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    return payload;
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof TransitionError) {
      const code = err.code === 'NOT_FOUND' ? 404 : err.code === 'CONFLICT' ? 409 : 422;
      return reply.code(code).send({ error: err.message, code: err.code });
    }
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'validation failed', issues: err.issues });
    if (err instanceof BackpressureError) return reply.code(429).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? 'internal error' : (err as Error).message });
  });

  await app.register(productionRoutes);
  await app.register(authRoutes);
  await app.register(systemRoutes);
  await app.register(topicRoutes);
  await app.register(mediaRoutes);
  await app.register(intelligenceRoutes);
  return app;
}
