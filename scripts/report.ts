// Per-variant experiment results computed ONLY from our own tables, to
// cross-check the Flagsmith dashboard.
//
//   npm run report                      # all exposed traffic
//   npm run report -- --prefix sim_     # only simulator users
import { parseArgs } from 'node:util';
import { createPool } from '../src/db.js';
import { env } from '../src/env.js';

const { values: args } = parseArgs({ options: { prefix: { type: 'string', default: '' } } });

// Population = searches where Flagsmith recorded an exposure: the same people
// Flagsmith analyses. Fallback and dev-override searches are excluded.
// `conversion_rate` = share of users with >= 1 click, which is how Flagsmith
// scores a conversion metric (per identity). `ctr` = clicks / searches.
const PER_VARIANT_SQL = `
  WITH exposed AS (
    SELECT id, user_id, variant
    FROM search_logs
    WHERE exposed AND assignment_source = 'flagsmith' AND user_id LIKE $1 || '%'
  ),
  per_search AS (
    SELECT e.id, e.user_id, e.variant, count(c.id) AS clicks
    FROM exposed e LEFT JOIN clicks c ON c.search_log_id = e.id
    GROUP BY e.id, e.user_id, e.variant
  ),
  positions AS (
    SELECT c.variant, avg(c.position) AS mean_click_position
    FROM clicks c JOIN exposed e ON e.id = c.search_log_id
    GROUP BY c.variant
  )
  SELECT p.variant,
         count(DISTINCT p.user_id)::int                              AS users,
         count(*)::int                                               AS searches,
         sum(p.clicks)::int                                          AS clicks,
         count(DISTINCT p.user_id) FILTER (WHERE p.clicks > 0)::int  AS converted_users,
         round(sum(p.clicks)::numeric / count(*), 4)::float8         AS ctr,
         round(count(DISTINCT p.user_id) FILTER (WHERE p.clicks > 0)::numeric
               / count(DISTINCT p.user_id), 4)::float8               AS conversion_rate,
         round(pos.mean_click_position, 2)::float8                   AS mean_click_position
  FROM per_search p LEFT JOIN positions pos USING (variant)
  GROUP BY p.variant, pos.mean_click_position
  ORDER BY p.variant`;

// Sanity view: how much traffic was NOT counted, and why.
const EXCLUDED_SQL = `
  SELECT assignment_source, exposed, variant, count(*)::int AS searches
  FROM search_logs WHERE user_id LIKE $1 || '%'
  GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`;

interface VariantRow {
  variant: string;
  users: number;
  converted_users: number;
  conversion_rate: number;
}

// Standard normal CDF (Abramowitz & Stegun 7.1.26 erf approximation, error < 1.5e-7).
function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

// Two-proportion z-test on per-user conversion: is the hybrid-vs-control
// difference larger than random assignment noise would plausibly produce?
function compare(control: VariantRow, hybrid: VariantRow) {
  const p1 = control.converted_users / control.users;
  const p2 = hybrid.converted_users / hybrid.users;
  const pooled = (control.converted_users + hybrid.converted_users) / (control.users + hybrid.users);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / control.users + 1 / hybrid.users));
  const z = se === 0 ? 0 : (p2 - p1) / se;
  const p = 2 * (1 - normalCdf(Math.abs(z)));
  return {
    'control conversion': `${(100 * p1).toFixed(2)}%`,
    'hybrid conversion': `${(100 * p2).toFixed(2)}%`,
    'relative lift': p1 === 0 ? 'n/a' : `${((100 * (p2 - p1)) / p1).toFixed(1)}%`,
    'z score': z.toFixed(2),
    // A p-value is never exactly 0; "0.0000" would misstate it.
    'p-value (two-sided)': p < 0.0001 ? '< 0.0001' : p.toFixed(4),
    'hypothesis (lift >= 10%)': p1 > 0 && (p2 - p1) / p1 >= 0.1 ? 'lift met' : 'lift NOT met',
  };
}

const pool = createPool(env.DATABASE_URL);
try {
  const label = args.prefix ? `users starting with "${args.prefix}"` : 'all users';
  const { rows } = await pool.query<VariantRow>(PER_VARIANT_SQL, [args.prefix]);
  console.log(`\nExposed traffic per variant (${label}):`);
  console.table(rows);

  const control = rows.find((r) => r.variant === 'control');
  const hybrid = rows.find((r) => r.variant === 'hybrid');
  if (control && hybrid) {
    console.log('Hybrid vs control (per-user conversion):');
    console.table(compare(control, hybrid));
  } else {
    console.log('Need exposed traffic in BOTH variants to compare. Is the experiment running?');
  }

  console.log('All logged searches by assignment source (only flagsmith + exposed=true are counted above):');
  console.table((await pool.query(EXCLUDED_SQL, [args.prefix])).rows);
} finally {
  await pool.end();
}
