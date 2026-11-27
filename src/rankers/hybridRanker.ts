import { HYBRID_WEIGHTS, RESULT_LIMIT } from '../config/ranking.js';
import type { RankedProduct, Ranker } from './types.js';

// The three raw signals live on very different scales:
//   ts_rank        ~ 0.01 .. 1
//   ln(1 + sales)  ~ 0 .. 10
//   rating         ~ 0 .. 5
// Weighting them raw would let popularity dominate, so each is first scaled
// to 0..1 *within the set of products that matched this query*:
//   relevance  / max(relevance)  -> best text match = 1
//   ln(1+s)    / max(ln(1+s))    -> best seller among matches = 1
//   rating     / 5
// Only products that match the text query are candidates at all, so
// popularity re-orders relevant results; it can't pull in irrelevant ones.
const SQL = `
  WITH matches AS (
    SELECT p.id, p.name, p.category, p.price, p.rating, p.sales_count,
           ts_rank(p.search_vector, q)::float8   AS relevance,
           ln(1 + p.sales_count::float8)        AS log_sales
    FROM products p, websearch_to_tsquery('english', $1) AS q
    WHERE p.search_vector @@ q
  ),
  normalised AS (
    SELECT *,
           coalesce(relevance / nullif(max(relevance) OVER (), 0), 0) AS rel_n,
           coalesce(log_sales / nullif(max(log_sales) OVER (), 0), 0) AS pop_n,
           rating::float8 / 5.0                                       AS rating_n
    FROM matches
  )
  SELECT id, name, category,
         price::float8  AS price,
         rating::float8 AS rating,
         sales_count    AS "salesCount",
         ($2::float8 * rel_n + $3::float8 * pop_n + $4::float8 * rating_n) AS score
  FROM normalised
  ORDER BY score DESC, id ASC
  LIMIT $5`;

export const hybridRanker: Ranker = async (db, query) => {
  const { relevance, popularity, rating } = HYBRID_WEIGHTS;
  const { rows } = await db.query<RankedProduct>(SQL, [query, relevance, popularity, rating, RESULT_LIMIT]);
  return rows;
};
