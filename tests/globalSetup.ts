import { runMigrations } from '../src/migrator.js';
import { createTestPool } from './testDb.js';

// Bring the test database's schema up to date once before any test file runs.
export default async function setup() {
  const pool = createTestPool();
  try {
    await runMigrations(pool, () => {});
  } finally {
    await pool.end();
  }
}
