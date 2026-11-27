import 'dotenv/config';
import { createPool } from '../src/db.js';

// Tests run against a real Postgres (the rankers ARE SQL, so mocking the DB
// would test nothing), but a separate database so seeded data is never touched.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://rankwars:rankwars@localhost:5433/rankwars_test';

export const createTestPool = () => createPool(TEST_DATABASE_URL);

export interface FixtureProduct {
  name: string;
  description: string;
  category: string;
  rating: number;
  salesCount: number;
}

// Inserts fixtures in order and returns their ids in the same order.
export async function insertProducts(
  db: ReturnType<typeof createTestPool>,
  products: FixtureProduct[],
): Promise<number[]> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO products (name, description, category, price, rating, sales_count)
     SELECT n, d, c, 10, r, s
     FROM unnest($1::text[], $2::text[], $3::text[], $4::numeric[], $5::int[]) AS t(n, d, c, r, s)
     RETURNING id`,
    [
      products.map((p) => p.name),
      products.map((p) => p.description),
      products.map((p) => p.category),
      products.map((p) => p.rating),
      products.map((p) => p.salesCount),
    ],
  );
  return rows.map((r) => r.id);
}

export const resetTables = (db: ReturnType<typeof createTestPool>) =>
  db.query('TRUNCATE clicks, search_logs, products RESTART IDENTITY');
