import { Router } from 'express';
import { z } from 'zod';
import type { Queryable } from '../db.js';
import { rankers, VARIANTS } from '../rankers/index.js';
import { readUserId } from './userId.js';

const SearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  // TEMPORARY (Phase 1 only): manual variant pick for testing.
  // Phase 2 replaces this with the Flagsmith experiment flag.
  variant: z.enum(VARIANTS).default('control'),
});

export function searchRouter(db: Queryable): Router {
  const router = Router();

  router.get('/search', async (req, res) => {
    const userId = readUserId(req);
    if (!userId) return res.status(400).json({ error: 'x-user-id header is required' });

    const parsed = SearchQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'invalid query', issues: parsed.error.issues });
    const { q, variant } = parsed.data;

    const products = await rankers[variant](db, q);
    const resultIds = products.map((p) => p.id);

    // Log every search, including zero-result ones: they are part of the
    // denominator for click-through rate.
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO search_logs (user_id, query, variant, result_ids)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [userId, q, variant, resultIds],
    );

    res.json({
      searchLogId: Number(rows[0].id),
      variant,
      results: products.map((p, i) => ({ position: i + 1, ...p })),
    });
  });

  return router;
}
