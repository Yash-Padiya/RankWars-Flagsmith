import { Router } from 'express';
import type { Queryable } from '../db.js';

// Catalogue dump for the traffic simulator ONLY (mounted when SIM_MODE=true).
// It exposes product facts (incl. sales_count, used to model demand) but
// nothing about rankings or experiment variants.
export function devRouter(db: Queryable): Router {
  const router = Router();
  router.get('/dev/products', async (_req, res) => {
    const { rows } = await db.query(
      'SELECT id, name, category, sales_count AS "salesCount" FROM products ORDER BY id',
    );
    res.json(rows);
  });
  return router;
}
