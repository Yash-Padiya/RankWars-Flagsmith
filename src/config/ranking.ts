// Single source of truth for the hybrid ranker's weights.
// Each signal is normalised to 0..1 before weighting (see hybridRanker.ts),
// so these numbers are directly comparable shares of the final score.
export const HYBRID_WEIGHTS = {
  relevance: 0.6, // text match quality (ts_rank)
  popularity: 0.3, // ln(1 + sales_count): log damps the long tail so one mega-seller can't swamp everything
  rating: 0.1, // average star rating
} as const;

export const RESULT_LIMIT = 10;
