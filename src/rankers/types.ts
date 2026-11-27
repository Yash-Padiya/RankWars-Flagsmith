import type { Queryable } from '../db.js';

export const VARIANTS = ['control', 'hybrid'] as const;
export type Variant = (typeof VARIANTS)[number];

export interface RankedProduct {
  id: number;
  name: string;
  category: string;
  price: number;
  rating: number;
  salesCount: number;
  score: number;
}

export type Ranker = (db: Queryable, query: string) => Promise<RankedProduct[]>;
