// Shopper-model parameters: every probability lives here.
// Shared by simulate.ts (random traffic) and expected.ts (exact expected
// values), so the two can never disagree about the model.
export const CONFIG = {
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

export const queriesFor = (category: string): string[] => CONFIG.broadQueries[category] ?? [category];
