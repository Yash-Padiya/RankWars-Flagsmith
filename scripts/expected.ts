// Exact EXPECTED conversion per ranker under the simulator's shopper model.
// No randomness and no Flagsmith: it runs both rankers on the seeded catalogue
// and sums, over every category x query x target, the probability that this
// shopper occurs times the probability they click.
//
//   npm run expected                         # model as configured (70% popular intent)
//   npm run expected -- --popular-share 0    # sensitivity: all shoppers niche
//
// Mirrors simulate.ts exactly: category uniform, query uniform within the
// category, target = share x sales-weighted + (1 - share) x uniform,
// click probability by the target's position in the top 10.
import { parseArgs } from 'node:util';
import { createPool, type Queryable } from '../src/db.js';
import { env } from '../src/env.js';
import { controlRanker, hybridRanker, type Ranker } from '../src/rankers/index.js';
import { CONFIG, queriesFor } from './simConfig.js';

const { values: args } = parseArgs({ options: { 'popular-share': { type: 'string' } } });
const share = args['popular-share'] !== undefined ? Number(args['popular-share']) : CONFIG.popularityWeightedShare;

interface Product {
  id: number;
  category: string;
  sales: number;
}

// P(click) for a popular-intent shopper and for a niche-intent shopper, each
// averaged over categories and queries.
async function expectedClickRates(db: Queryable, ranker: Ranker, products: Product[]) {
  const categories = [...new Set(products.map((p) => p.category))].sort();
  let popular = 0;
  let niche = 0;
  for (const category of categories) {
    const items = products.filter((p) => p.category === category);
    const totalSales = items.reduce((s, p) => s + p.sales, 0);
    const queries = queriesFor(category);
    for (const q of queries) {
      const position = new Map((await ranker(db, q)).map((r, i) => [r.id, i]));
      const weight = 1 / categories.length / queries.length; // P(this category and query)
      for (const target of items) {
        const pos = position.get(target.id);
        if (pos === undefined) continue; // not in the top 10: no click possible
        const pClick = CONFIG.clickProbByPosition[pos] ?? 0;
        popular += weight * (target.sales / totalSales) * pClick;
        niche += weight * (1 / items.length) * pClick;
      }
    }
  }
  return { popular, niche, overall: share * popular + (1 - share) * niche };
}

const pct = (x: number) => `${(100 * x).toFixed(2)}%`;

const pool = createPool(env.DATABASE_URL);
try {
  const { rows: products } = await pool.query<Product>(
    'SELECT id, category, sales_count AS sales FROM products',
  );
  const control = await expectedClickRates(pool, controlRanker, products);
  const hybrid = await expectedClickRates(pool, hybridRanker, products);

  console.log(`\nExpected conversion (popular share ${share}, ${products.length} products):`);
  console.table({
    'popular-intent shoppers': { control: pct(control.popular), hybrid: pct(hybrid.popular) },
    'niche-intent shoppers': { control: pct(control.niche), hybrid: pct(hybrid.niche) },
    [`overall (${Math.round(share * 100)}/${Math.round((1 - share) * 100)} mix)`]: {
      control: pct(control.overall),
      hybrid: pct(hybrid.overall),
    },
  });
  const lift = (hybrid.overall - control.overall) / control.overall;
  console.log(`Expected relative lift: ${(100 * lift).toFixed(1)}%`);
} finally {
  await pool.end();
}
