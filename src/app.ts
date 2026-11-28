import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { Queryable } from './db.js';
import type { Experiment } from './experiment.js';
import { clickRouter } from './http/clickRoute.js';
import { devRouter } from './http/devRoute.js';
import { searchRouter } from './http/searchRoute.js';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');

// No real visitor gets anywhere near this; it's sized to clear our own
// traffic simulator (300 shoppers, concurrency 5, up to 2 requests each) run
// from a single IP, while still stopping a genuinely runaway/abusive client
// from hammering Render's free-tier Postgres or the Flagsmith event quota.
const DEFAULT_RATE_LIMIT = { windowMs: 60_000, max: 1000 };

export interface AppDeps {
  db: Queryable;
  experiment: Experiment;
  allowVariantOverride: boolean;
  simMode?: boolean; // enables GET /dev/products for the traffic simulator
  rateLimit?: { windowMs: number; max: number }; // per-IP limit on /search and /click
}

// Dependencies are injected (not globals) so tests can pass a fake experiment
// and a test database.
export function createApp(deps: AppDeps) {
  const app = express();
  // Render terminates TLS behind a proxy; without this every request looks
  // like it comes from the proxy's IP and they'd all share one rate limit.
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10kb' }));
  // Demo search page (public/index.html) served from the same origin, so it
  // calls /search and /click without any CORS setup.
  app.use(express.static(PUBLIC_DIR));

  app.get('/health', async (_req, res) => {
    await deps.db.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  const limiter = rateLimit({
    ...(deps.rateLimit ?? DEFAULT_RATE_LIMIT),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'too many requests, slow down' },
  });
  app.use('/search', limiter);
  app.use('/click', limiter);

  app.use(searchRouter(deps));
  app.use(clickRouter(deps));
  if (deps.simMode) app.use(devRouter(deps.db));

  // Express 5 forwards rejected async handlers here automatically.
  app.use((err: Error & { type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.type === 'entity.parse.failed') return void res.status(400).json({ error: 'malformed JSON' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
