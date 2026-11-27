import { Router } from 'express';
import { z } from 'zod';
import type { Queryable } from '../db.js';
import type { Assignment, Experiment } from '../experiment.js';
import { rankers, VARIANTS } from '../rankers/index.js';
import { readUserId } from './userId.js';

const SearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  // Dev-only manual pick; ignored unless allowVariantOverride is on.
  variant: z.enum(VARIANTS).optional(),
});

export interface SearchDeps {
  db: Queryable;
  experiment: Experiment;
  // true only in development: lets you force a ranker AND echoes the variant
  // in the response. Off in production so clients can't pick or see their arm.
  allowVariantOverride: boolean;
}

export function searchRouter({ db, experiment, allowVariantOverride }: SearchDeps): Router {
  const router = Router();

  router.get('/search', async (req, res) => {
    const userId = readUserId(req);
    if (!userId) return void res.status(400).json({ error: 'x-user-id header is required' });

    const parsed = SearchQuerySchema.safeParse(req.query);
    if (!parsed.success) return void res.status(400).json({ error: 'invalid query', issues: parsed.error.issues });
    const { q, variant: override } = parsed.data;

    // An override never calls Flagsmith, so it can't record an exposure and
    // pollute the experiment with hand-picked traffic.
    const assignment: Assignment =
      allowVariantOverride && override
        ? { variant: override, exposed: false, source: 'override' }
        : await experiment.assign(userId);

    const products = await rankers[assignment.variant](db, q);

    // Log every search, including zero-result ones: they are part of the
    // denominator for click-through rate.
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO search_logs (user_id, query, variant, result_ids, exposed, assignment_source)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [userId, q, assignment.variant, products.map((p) => p.id), assignment.exposed, assignment.source],
    );

    res.json({
      searchLogId: Number(rows[0].id),
      ...(allowVariantOverride && { variant: assignment.variant }),
      results: products.map((p, i) => ({ position: i + 1, ...p })),
    });
  });

  return router;
}
