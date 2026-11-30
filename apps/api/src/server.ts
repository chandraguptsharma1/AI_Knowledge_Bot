import { closePool, getSetting, migrate } from '@tkt/database';
import { closeQueues, closeSharedRedis, setGlobalPause } from '@tkt/queue-sdk';
import { buildApp } from './app.js';
import { ensureOwner } from './auth.js';

const app = await buildApp();

await migrate((m) => app.log.info(m));
await ensureOwner((m) => app.log.info(m));
// Re-apply persisted global pause to queues (e.g. after Redis was wiped).
if (await getSetting('production.global_pause', false)) await setGlobalPause(true);

const port = Number(process.env.API_PORT ?? 4410);
const host = process.env.API_HOST ?? '127.0.0.1';
await app.listen({ port, host });

async function shutdown() {
  await app.close();
  await closeQueues();
  await closeSharedRedis();
  await closePool();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
