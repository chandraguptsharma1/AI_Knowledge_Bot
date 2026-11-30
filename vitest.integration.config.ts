import { defineConfig } from 'vitest/config';

// Integration tests need `npm run infra:up` + `npm run db:migrate`.
// They spawn real worker processes and talk to real Postgres/Redis.
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
