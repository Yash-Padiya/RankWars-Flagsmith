import pg from 'pg';

// Anything that can run a query: the Pool, or a single client inside a transaction.
// Rankers accept this so tests can point them at the test database.
export type Queryable = Pick<pg.Pool, 'query'>;

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10 });
}
