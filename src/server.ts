import { createApp } from './app.js';
import { createPool } from './db.js';
import { env } from './env.js';

const pool = createPool(env.DATABASE_URL);
const server = createApp(pool).listen(env.PORT, () => {
  console.log(`RankWars API listening on http://localhost:${env.PORT}`);
});

// Stop accepting requests, let in-flight ones finish, then close DB connections.
// (Phase 2 adds flushing Flagsmith events here.)
async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
