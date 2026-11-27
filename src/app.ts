import express, { type NextFunction, type Request, type Response } from 'express';
import type { Queryable } from './db.js';
import { clickRouter } from './http/clickRoute.js';
import { searchRouter } from './http/searchRoute.js';

// App is built from a db handle (not a global) so tests can inject their own.
export function createApp(db: Queryable) {
  const app = express();
  app.use(express.json({ limit: '10kb' }));

  app.get('/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  app.use(searchRouter(db));
  app.use(clickRouter(db));

  // Express 5 forwards rejected async handlers here automatically.
  app.use((err: Error & { type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'malformed JSON' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
