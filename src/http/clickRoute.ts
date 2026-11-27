import { Router } from 'express';
import { z } from 'zod';
import type { Queryable } from '../db.js';
import { readUserId } from './userId.js';

const ClickBodySchema = z.object({
  searchLogId: z.number().int().positive(),
  productId: z.number().int().positive(),
  position: z.number().int().min(1).max(10),
});

// INSERT ... SELECT so the click is only recorded if it matches a real search
// by the same user, and the product really was shown at that position.
// The variant is copied from the search log, never trusted from the client.
const INSERT_CLICK = `
  INSERT INTO clicks (user_id, search_log_id, product_id, position, variant)
  SELECT s.user_id, s.id, $3::int, $4::int, s.variant
  FROM search_logs s
  WHERE s.id = $1 AND s.user_id = $2 AND s.result_ids[$4::int] = $3::int
  RETURNING id`;

export function clickRouter(db: Queryable): Router {
  const router = Router();

  router.post('/click', async (req, res) => {
    const userId = readUserId(req);
    if (!userId) return res.status(400).json({ error: 'x-user-id header is required' });

    const parsed = ClickBodySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid body', issues: parsed.error.issues });
    const { searchLogId, productId, position } = parsed.data;

    const { rows } = await db.query<{ id: string }>(INSERT_CLICK, [searchLogId, userId, productId, position]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'no matching search result for this user/position' });
    }
    res.status(201).json({ clickId: Number(rows[0].id) });
  });

  return router;
}
