// Pure, testable pieces of the shopper model. No I/O, no knowledge of variants.

export type Rng = () => number; // uniform in [0, 1)

// Small seeded PRNG (mulberry32) so a run's shopper behaviour can be replayed with --seed.
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SimProduct {
  id: number;
  name: string;
  category: string;
  salesCount: number;
}

export type ShopperMode = 'popular' | 'niche';

export function pickUniform<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)];
}

// Roulette-wheel selection: probability of each item is weight / total weight.
export function pickWeighted<T>(items: readonly T[], weight: (item: T) => number, rng: Rng): T {
  const total = items.reduce((sum, item) => sum + weight(item), 0);
  let r = rng() * total;
  for (const item of items) {
    r -= weight(item);
    if (r < 0) return item;
  }
  return items[items.length - 1]; // floating-point safety
}

// Demand model: some shoppers want what most people buy (weighted by past
// sales), the rest want any product equally (niche intent).
export function pickTarget(
  candidates: readonly SimProduct[],
  popularShare: number,
  rng: Rng,
): { target: SimProduct; mode: ShopperMode } {
  return rng() < popularShare
    ? { target: pickWeighted(candidates, (p) => p.salesCount, rng), mode: 'popular' }
    : { target: pickUniform(candidates, rng), mode: 'niche' };
}

// Position-bias click model: the shopper clicks ONLY their target, and only
// with a probability that falls with the position it was shown at.
// Returns the 1-based position to click, or null for no click.
export function decideClick(
  results: readonly { id: number; position: number }[],
  targetId: number,
  clickProbByPosition: readonly number[],
  rng: Rng,
): number | null {
  const hit = results.find((r) => r.id === targetId);
  if (!hit) return null;
  const p = clickProbByPosition[hit.position - 1] ?? 0;
  return rng() < p ? hit.position : null;
}
