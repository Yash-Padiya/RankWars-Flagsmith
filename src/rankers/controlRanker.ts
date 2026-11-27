import { RESULT_LIMIT } from '../config/ranking.js';
import type { RankedProduct, Ranker } from './types.js';

// websearch_to_tsquery parses user input safely (quotes, "or", "-word") and
// never throws on odd syntax, unlike to_tsquery.
// The `id` tiebreak makes ordering deterministic when scores are equal.
// Numeric columns are cast to float8 because `pg` returns NUMERIC as strings.
const SQL = `
  SELECT p.id, p.name, p.category,
         p.price::float8                  AS price,
         p.rating::float8                 AS rating,
         p.sales_count                    AS "salesCount",
         ts_rank(p.search_vector, q)::float8 AS score
  FROM products p, websearch_to_tsquery('english', $1) AS q
  WHERE p.search_vector @@ q
  ORDER BY score DESC, p.id ASC
  LIMIT $2`;

export const controlRanker: Ranker = async (db, query) => {
  const { rows } = await db.query<RankedProduct>(SQL, [query, RESULT_LIMIT]);
  return rows;
};
