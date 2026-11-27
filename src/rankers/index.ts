import { controlRanker } from './controlRanker.js';
import { hybridRanker } from './hybridRanker.js';
import type { Ranker, Variant } from './types.js';

export { controlRanker, hybridRanker };
export * from './types.js';

// Lookup table rather than if/else so adding a variant is a one-line change.
export const rankers: Record<Variant, Ranker> = {
  control: controlRanker,
  hybrid: hybridRanker,
};
