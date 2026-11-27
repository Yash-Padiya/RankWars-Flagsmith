import { createApp } from './app.js';
import { createPool } from './db.js';
import { env } from './env.js';
import { createExperiment } from './experiment.js';
import { createFlagsmith } from './flagsmith.js';

const pool = createPool(env.DATABASE_URL);
const flagsmith = createFlagsmith({
  serverKey: env.FLAGSMITH_SERVER_KEY,
  apiUrl: env.FLAGSMITH_API_URL,
  eventsUrl: env.FLAGSMITH_EVENTS_URL,
});
const allowVariantOverride = env.NODE_ENV === 'development';

const server = createApp({
  db: pool,
  experiment: createExperiment(flagsmith),
  allowVariantOverride,
  simMode: env.SIM_MODE,
}).listen(env.PORT, () => {
  console.log(`RankWars API listening on http://localhost:${env.PORT} (NODE_ENV=${env.NODE_ENV})`);
  if (allowVariantOverride) console.log('?variant= override is ENABLED (development only)');
  if (env.SIM_MODE) console.log('SIM_MODE: GET /dev/products is enabled');
});

// Order matters:
// 1. stop accepting requests and let in-flight ones finish (they may still buffer events),
// 2. flush buffered exposure/conversion events to Flagsmith (otherwise up to ~10s of events are lost),
// 3. close DB connections.
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  // Safety net: never hang forever on a stuck connection or network call.
  setTimeout(() => process.exit(1), 15_000).unref();

  server.close(async () => {
    await flagsmith.close(10_000);
    console.log('flagsmith events flushed');
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
