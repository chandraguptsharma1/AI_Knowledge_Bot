/**
 * Run ONE bot as its own process:  npm run bot -- <bot-id>
 * Each bot is isolated: a crash here never affects other bots.
 */
import { closePool, loadEnv } from '@tkt/database';
import { BotWorker, closeQueues, closeSharedRedis } from '@tkt/queue-sdk';
import { REGISTRY, implementedBots } from './registry.js';

loadEnv();
const botId = process.argv[2];
if (!botId || !REGISTRY[botId]) {
  console.error(`Usage: npm run bot -- <bot-id>\nImplemented bots: ${implementedBots().join(', ')}`);
  process.exit(2);
}

const worker = new BotWorker(REGISTRY[botId]!);
let exiting = false;

async function shutdown(code: number) {
  if (exiting) return;
  exiting = true;
  const force = setTimeout(() => process.exit(code), 60_000);
  force.unref();
  try {
    await worker.stop();
    await closeQueues();
    await closeSharedRedis();
    await closePool();
  } finally {
    process.exit(code);
  }
}

worker.onExitRequest = (code) => void shutdown(code);
process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
process.on('unhandledRejection', (err) => console.error(`[${botId}] unhandled rejection:`, err));

(async () => {
  await REGISTRY[botId]!.onStart?.();
  await worker.start();
})().catch((err) => {
  console.error(`[${botId}] failed to start:`, err);
  process.exit(1);
});
