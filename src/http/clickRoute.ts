import { Router } from 'express';
import { z } from 'zod';
import type { Queryable } from '../db.js';
import type { Experiment } from '../experiment.js';
import { readUserId } from './userId.js';

const ClickBodySchema = z.object({
  searchLogId: z.number().int().positive(),
  productId: z.number().int().positive(),
  position: z.number().int().min(1).max(10),
});

// The click is only recorded if it matches a real search by the same user and
// the product really was shown at that position. The variant is copied from
// the search log, never trusted from the client.
const INSERT_CLICK = `
  WITH s AS (
    SELECT id, user_id, variant, exposed
    FROM search_logs
    WHERE id = $1 AND user_id = $2 AND result_ids[$4::int] = $3::int
  ), ins AS (
    INSERT INTO clicks (user_id, search_log_id, product_id, position, variant)
    SELECT user_id, id, $3::int, $4::int, variant FROM s
    RETURNING id
  )
  SELECT ins.id, s.exposed FROM ins, s`;

export interface ClickDeps {
  db: Queryable;
  experiment: Experiment;
}

export function clickRouter({ db, experiment }: ClickDeps): Router {
  const router = Router();

  router.post('/click', async (req, res) => {
    const userId = readUserId(req);
    if (!userId) return void res.status(400).json({ error: 'x-user-id header is required' });

    const parsed = ClickBodySchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'invalid body', issues: parsed.error.issues });
    const { searchLogId, productId, position } = parsed.data;

    const { rows } = await db.query<{ id: string; exposed: boolean }>(INSERT_CLICK, [
      searchLogId,
      userId,
      productId,
      position,
    ]);
    if (rows.length === 0) {
      return void res.status(404).json({ error: 'no matching search result for this user/position' });
    }

    // Only searches that were real exposures produce a conversion. A click on
    // a fallback/override search would credit whatever arm Flagsmith assigned
    // this user, even though they were shown something else.
    // userId here is the same x-user-id used as the identity in /search
    // (the SQL above guarantees the search belongs to this user).
    if (rows[0].exposed) experiment.trackClick(userId);

    res.status(201).json({ clickId: Number(rows[0].id) });
  });

  return router;
}
