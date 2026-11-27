import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { controlRanker, hybridRanker } from '../src/rankers/index.js';
import { createTestPool, insertProducts, resetTables } from './testDb.js';

const db = createTestPool();
afterAll(() => db.end());

// Two products with IDENTICAL text and rating, differing only in sales.
// The low-seller is inserted first so it gets the lower id; control's id
// tiebreak therefore puts it first, which makes the hybrid difference visible.
const lowSeller = { name: 'Kestrel Wireless Headphones A1', description: 'Wireless headphones with foam cushions.', category: 'headphones', rating: 4.0, salesCount: 3 };
const bestseller = { name: 'Auralis Wireless Headphones B2', description: 'Wireless headphones with foam cushions.', category: 'headphones', rating: 4.0, salesCount: 20_000 };
// Huge seller, but the query words only appear in its description (weight C).
const weakMatchMegaSeller = { name: 'Zentro Travel Backpack', description: 'Has a pocket for your wireless headphones.', category: 'backpacks', rating: 5.0, salesCount: 50_000 };
const unrelated = { name: 'Nordwave Gaming Laptop', description: 'Fast laptop.', category: 'laptops', rating: 4.5, salesCount: 9_000 };

let ids: { low: number; best: number; weak: number; unrelated: number };

beforeEach(async () => {
  await resetTables(db);
  const [low, best, weak, unrel] = await insertProducts(db, [lowSeller, bestseller, weakMatchMegaSeller, unrelated]);
  ids = { low, best, weak, unrelated: unrel };
});

describe('controlRanker', () => {
  it('returns only text matches, ordered by ts_rank with id tiebreak', async () => {
    const results = await controlRanker(db, 'wireless headphones');
    expect(results.map((r) => r.id)).toEqual([ids.low, ids.best, ids.weak]);
  });

  it('ignores sales: equal-text products tie on score', async () => {
    const [first, second] = await controlRanker(db, 'wireless headphones');
    expect(first.score).toBeCloseTo(second.score, 10);
  });

  it('returns an empty list when nothing matches', async () => {
    expect(await controlRanker(db, 'espresso machine')).toEqual([]);
  });
});

describe('hybridRanker', () => {
  it('ranks a bestseller above a low-seller of equal relevance', async () => {
    const results = await hybridRanker(db, 'wireless headphones');
    const order = results.map((r) => r.id);
    expect(order.indexOf(ids.best)).toBeLessThan(order.indexOf(ids.low));
  });

  it('does not let popularity override a much stronger text match', async () => {
    const order = (await hybridRanker(db, 'wireless headphones')).map((r) => r.id);
    expect(order.indexOf(ids.low)).toBeLessThan(order.indexOf(ids.weak));
  });

  it('never returns non-matching products', async () => {
    const order = (await hybridRanker(db, 'wireless headphones')).map((r) => r.id);
    expect(order).not.toContain(ids.unrelated);
  });

  it('produces normalised scores in 0..1', async () => {
    for (const r of await hybridRanker(db, 'wireless headphones')) {
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(1);
    }
  });
});

describe('both rankers', () => {
  it('cap results at 10', async () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ ...lowSeller, name: `Brand${i} Wireless Headphones`, salesCount: i }));
    await insertProducts(db, many);
    expect(await controlRanker(db, 'wireless headphones')).toHaveLength(10);
    expect(await hybridRanker(db, 'wireless headphones')).toHaveLength(10);
  });
});
