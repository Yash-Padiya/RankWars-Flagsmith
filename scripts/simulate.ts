// Traffic simulator: virtual shoppers hit the REAL API over HTTP.
// It never reads or sends the variant. Any difference between arms can only
// come from the backend's real ranking.
//
//   npm run simulate -- --users 300 --concurrency 5 --base-url http://localhost:3000 [--seed 42]
//
// Server must run with NODE_ENV=production (no override, variant hidden) and SIM_MODE=true.
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { decideClick, mulberry32, pickTarget, pickUniform, type ShopperMode, type SimProduct } from './simLib.js';

// ---------------------------------------------------------------------------
// Model parameters: every probability lives here.
// ---------------------------------------------------------------------------
const CONFIG = {
  // Share of shoppers whose target is chosen in proportion to sales_count.
  // The rest (1 - this) pick uniformly at random within the category.
  popularityWeightedShare: 0.7,
  // P(click | target shown at position p), p = 1..10. Classic position-bias
  // curve: people mostly click near the top even when the item is further down.
  clickProbByPosition: [0.6, 0.4, 0.3, 0.22, 0.16, 0.12, 0.09, 0.07, 0.05, 0.04],
  // Random pause before each shopper starts (ms), so traffic is not one burst.
  delayMs: { min: 50, max: 300 },
  requestTimeoutMs: 10_000,
  // Broad queries per category. Each one matches EVERY product in its category
  // (the category name is in the search vector), so every target is findable
  // and only ranking decides whether it lands in the top 10.
  // Categories not listed here use their category name as the query.
  broadQueries: {
    headphones: ['headphones', 'wireless headphones'],
    laptops: ['laptop', 'laptops'],
    'running shoes': ['running shoes'],
    smartphones: ['smartphone', 'smartphones'],
    smartwatches: ['smartwatch', 'smartwatches'],
    'coffee makers': ['coffee maker', 'coffee makers'],
    backpacks: ['backpack', 'backpacks'],
    'office chairs': ['office chair', 'office chairs'],
    'bluetooth speakers': ['bluetooth speaker', 'speakers'],
    monitors: ['monitor', 'monitors'],
  } as Record<string, string[]>,
};

// ---------------------------------------------------------------------------

const { values: args } = parseArgs({
  options: {
    users: { type: 'string', default: '300' },
    concurrency: { type: 'string', default: '5' },
    'base-url': { type: 'string', default: process.env.BASE_URL ?? 'http://localhost:3000' },
    seed: { type: 'string' }, // replay identical shopper choices (user ids stay unique)
    // Sensitivity check: e.g. --popular-share 0 makes every shopper niche.
    'popular-share': { type: 'string' },
  },
});
if (args['popular-share'] !== undefined) CONFIG.popularityWeightedShare = Number(args['popular-share']);
const USERS = Number(args.users);
const CONCURRENCY = Number(args.concurrency);
const BASE_URL = args['base-url'].replace(/\/$/, '');
const SEED = args.seed !== undefined ? Number(args.seed) : Math.floor(Math.random() * 2 ** 32);
const rng = mulberry32(SEED);

class FairnessViolation extends Error {}

interface SearchResponse {
  searchLogId: number;
  results: { id: number; position: number }[];
}

interface ShopperOutcome {
  mode: ShopperMode;
  found: boolean;
  clickedPosition: number | null;
}

async function http<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, { ...init, signal: AbortSignal.timeout(CONFIG.requestTimeoutMs) });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function queryFor(category: string): string {
  return pickUniform(CONFIG.broadQueries[category] ?? [category], rng);
}

async function runShopper(byCategory: Map<string, SimProduct[]>, categories: string[]): Promise<ShopperOutcome> {
  const { min, max } = CONFIG.delayMs;
  await sleep(min + rng() * (max - min));

  const userId = `sim_${randomUUID()}`;
  const category = pickUniform(categories, rng);
  const { target, mode } = pickTarget(byCategory.get(category)!, CONFIG.popularityWeightedShare, rng);
  const headers = { 'x-user-id': userId };

  const body = await http<SearchResponse & Record<string, unknown>>(
    `/search?q=${encodeURIComponent(queryFor(category))}`,
    { headers },
  );
  // The arm must be invisible to us. If the server reveals it, it is in
  // development mode (where ?variant= overrides also work): refuse to run.
  if ('variant' in body) {
    throw new FairnessViolation('server exposes the variant: restart it with NODE_ENV=production');
  }

  // Only ids and positions are used: "where did my target end up?"
  const position = decideClick(body.results, target.id, CONFIG.clickProbByPosition, rng);
  if (position !== null) {
    await http('/click', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ searchLogId: body.searchLogId, productId: target.id, position }),
    });
  }
  return { mode, found: body.results.some((r) => r.id === target.id), clickedPosition: position };
}

function summarise(outcomes: ShopperOutcome[], errors: number) {
  const row = (list: ShopperOutcome[]) => {
    const clicks = list.filter((o) => o.clickedPosition !== null);
    const pct = (n: number) => (list.length ? `${((100 * n) / list.length).toFixed(1)}%` : '-');
    return {
      shoppers: list.length,
      searches: list.length,
      'target in top 10': pct(list.filter((o) => o.found).length),
      clicks: clicks.length,
      CTR: pct(clicks.length),
      'mean click pos': clicks.length
        ? (clicks.reduce((s, o) => s + o.clickedPosition!, 0) / clicks.length).toFixed(2)
        : '-',
    };
  };
  console.log(`\nSimulation finished (seed ${SEED}, ${errors} errors). Totals across BOTH arms:`);
  console.table({
    all: row(outcomes),
    'popular-intent': row(outcomes.filter((o) => o.mode === 'popular')),
    'niche-intent': row(outcomes.filter((o) => o.mode === 'niche')),
  });
  console.log('Per-variant results: npm run report -- --prefix sim_   (and in the Flagsmith dashboard).');
  console.log('Events are flushed every ~10s; stop the server with Ctrl+C to flush the rest immediately.');
}

async function main() {
  console.log(
    `Simulating ${USERS} shoppers against ${BASE_URL} ` +
      `(concurrency ${CONCURRENCY}, seed ${SEED}, popular share ${CONFIG.popularityWeightedShare})`,
  );
  const products = await http<SimProduct[]>('/dev/products').catch((err) => {
    throw new Error(`could not load /dev/products. Is the server running with SIM_MODE=true? (${err.message})`);
  });
  const byCategory = new Map<string, SimProduct[]>();
  for (const p of products) byCategory.set(p.category, [...(byCategory.get(p.category) ?? []), p]);
  const categories = [...byCategory.keys()].sort();

  const outcomes: ShopperOutcome[] = [];
  let next = 0;
  let errors = 0;
  let aborted: Error | null = null;

  // Fixed-size worker pool: CONCURRENCY shoppers in flight at any time.
  const worker = async () => {
    while (next < USERS && !aborted) {
      next++;
      try {
        outcomes.push(await runShopper(byCategory, categories));
        if (outcomes.length % 50 === 0) console.log(`  ${outcomes.length}/${USERS} shoppers done`);
      } catch (err) {
        if (err instanceof FairnessViolation) aborted = err;
        else {
          errors++;
          console.warn(`  shopper failed: ${(err as Error).message}`);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  if (aborted) throw aborted;
  summarise(outcomes, errors);
}

main().catch((err) => {
  console.error(`simulate: ${err.message}`);
  process.exit(1);
});
