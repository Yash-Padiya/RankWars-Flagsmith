import { describe, expect, it } from 'vitest';
import { decideClick, mulberry32, pickTarget, pickWeighted, type SimProduct } from '../scripts/simLib.js';

const CLICK_PROBS = [0.6, 0.4, 0.3, 0.22, 0.16, 0.12, 0.09, 0.07, 0.05, 0.04];
const results = [
  { id: 10, position: 1 },
  { id: 20, position: 2 },
];

describe('mulberry32', () => {
  it('is deterministic for a seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe('pickWeighted', () => {
  it('picks in proportion to weight', () => {
    const rng = mulberry32(1);
    const counts = { a: 0, b: 0 };
    for (let i = 0; i < 20_000; i++) counts[pickWeighted(['a', 'b'] as const, (x) => (x === 'a' ? 3 : 1), rng)]++;
    expect(counts.a / 20_000).toBeCloseTo(0.75, 1);
  });
});

describe('pickTarget', () => {
  const products: SimProduct[] = [
    { id: 1, name: 'best', category: 'c', salesCount: 9_000 },
    { id: 2, name: 'tail', category: 'c', salesCount: 1_000 },
  ];

  it('mixes popular (sales-weighted) and niche (uniform) shoppers at the configured share', () => {
    const rng = mulberry32(7);
    let popular = 0;
    let bestFromNiche = 0;
    let niche = 0;
    for (let i = 0; i < 20_000; i++) {
      const { target, mode } = pickTarget(products, 0.7, rng);
      if (mode === 'popular') popular++;
      else {
        niche++;
        if (target.id === 1) bestFromNiche++;
      }
    }
    expect(popular / 20_000).toBeCloseTo(0.7, 1);
    expect(bestFromNiche / niche).toBeCloseTo(0.5, 1); // niche ignores sales
  });
});

describe('decideClick', () => {
  it('never clicks when the target is not in the results', () => {
    expect(decideClick(results, 99, CLICK_PROBS, () => 0)).toBeNull();
  });

  it('clicks the target position when the draw is under its probability', () => {
    expect(decideClick(results, 20, CLICK_PROBS, () => 0.39)).toBe(2);
    expect(decideClick(results, 20, CLICK_PROBS, () => 0.41)).toBeNull();
  });

  it('click rate follows the position-bias curve', () => {
    const rng = mulberry32(3);
    let clicks = 0;
    for (let i = 0; i < 20_000; i++) if (decideClick(results, 10, CLICK_PROBS, rng) !== null) clicks++;
    expect(clicks / 20_000).toBeCloseTo(0.6, 1);
  });
});
