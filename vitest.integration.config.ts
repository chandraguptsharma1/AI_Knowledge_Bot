import { defineConfig } from 'vitest/config';
import { loadEnv } from './packages/database/src/env.js';
loadEnv();
const database = new URL(process.env.TKT_TEST_DATABASE_URL ?? process.env.DATABASE_URL!);
if (!process.env.TKT_TEST_DATABASE_URL) database.pathname += '_test';
if (!database.pathname.endsWith('_test')) throw new Error('Integration database name must end in _test');
process.env.DATABASE_URL = database.toString();
process.env.TKT_QUEUE_PREFIX = 'tkt-test';

// Integration tests need `npm run infra:up` + `npm run db:migrate`.
// They spawn real worker processes and talk to real Postgres/Redis.
export default defineConfig({
  test: {
    globalSetup: ['tests/integration/setup.ts'],
    env: { DATABASE_URL: database.toString(), TKT_QUEUE_PREFIX: 'tkt-test', LOG_LEVEL:'silent' },
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
