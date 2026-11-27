import { createPool } from '../src/db.js';
import { env } from '../src/env.js';
import { runMigrations } from '../src/migrator.js';

const pool = createPool(env.DATABASE_URL);
try {
  await runMigrations(pool);
  console.log('migrations up to date');
} finally {
  await pool.end();
}
