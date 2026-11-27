import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./tests/globalSetup.ts'],
    // All test files share one real Postgres test database and truncate it,
    // so they must not run concurrently.
    fileParallelism: false,
  },
});
