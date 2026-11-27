import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createTestPool, insertProducts, resetTables } from './testDb.js';

const db = createTestPool();
let server: Server;
let base: string;

beforeAll(async () => {
  server = createApp(db).listen(0); // port 0 = any free port
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await db.end();
});

beforeEach(async () => {
  await resetTables(db);
  await insertProducts(db, [
    { name: 'Kestrel Wireless Headphones A1', description: 'Wireless headphones.', category: 'headphones', rating: 4, salesCount: 3 },
    { name: 'Auralis Wireless Headphones B2', description: 'Wireless headphones.', category: 'headphones', rating: 4, salesCount: 20_000 },
  ]);
});

const search = (q: string, variant: string, userId = 'u1') =>
  fetch(`${base}/search?q=${encodeURIComponent(q)}&variant=${variant}`, { headers: { 'x-user-id': userId } });

const click = (body: unknown, userId = 'u1') =>
  fetch(`${base}/click`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-user-id': userId },
    body: JSON.stringify(body),
  });

describe('GET /search', () => {
  it('requires x-user-id', async () => {
    expect((await fetch(`${base}/search?q=headphones`)).status).toBe(400);
  });

  it('returns positioned results and logs the search', async () => {
    const res = await search('wireless headphones', 'hybrid');
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.variant).toBe('hybrid');
    expect(body.results.map((r: { position: number }) => r.position)).toEqual([1, 2]);

    const { rows } = await db.query('SELECT variant, result_ids FROM search_logs WHERE id = $1', [body.searchLogId]);
    expect(rows[0]).toEqual({ variant: 'hybrid', result_ids: body.results.map((r: { id: number }) => r.id) });
  });
});

describe('POST /click', () => {
  it('records a click that matches what the user was shown', async () => {
    const { searchLogId, results } = await (await search('wireless headphones', 'hybrid')).json();
    const res = await click({ searchLogId, productId: results[0].id, position: 1 });
    expect(res.status).toBe(201);

    const { rows } = await db.query('SELECT variant, position FROM clicks');
    expect(rows).toEqual([{ variant: 'hybrid', position: 1 }]);
  });

  it('rejects a click at a position that did not show that product', async () => {
    const { searchLogId, results } = await (await search('wireless headphones', 'control')).json();
    expect((await click({ searchLogId, productId: results[0].id, position: 2 })).status).toBe(404);
  });

  it("rejects a click on another user's search", async () => {
    const { searchLogId, results } = await (await search('wireless headphones', 'control')).json();
    expect((await click({ searchLogId, productId: results[0].id, position: 1 }, 'someone-else')).status).toBe(404);
  });
});
