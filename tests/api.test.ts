import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { Assignment, Experiment } from '../src/experiment.js';
import { createTestPool, insertProducts, resetTables } from './testDb.js';

const db = createTestPool();
afterAll(() => db.end());

// Fake experiment: lets each test choose what "Flagsmith" assigns and records conversions.
let assignment: Assignment;
const experiment: Experiment & { trackClick: ReturnType<typeof vi.fn> } = {
  assign: vi.fn(async () => assignment),
  trackClick: vi.fn(),
};

let server: Server;
let base: string;

async function start(allowVariantOverride: boolean) {
  server = createApp({ db, experiment, allowVariantOverride }).listen(0); // port 0 = any free port
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterEach(() => new Promise((r) => server.close(r)));

beforeEach(async () => {
  vi.clearAllMocks();
  assignment = { variant: 'hybrid', exposed: true, source: 'flagsmith' };
  await resetTables(db);
  await insertProducts(db, [
    { name: 'Kestrel Wireless Headphones A1', description: 'Wireless headphones.', category: 'headphones', rating: 4, salesCount: 3 },
    { name: 'Auralis Wireless Headphones B2', description: 'Wireless headphones.', category: 'headphones', rating: 4, salesCount: 20_000 },
  ]);
});

const search = (q: string, userId = 'u1', extra = '') =>
  fetch(`${base}/search?q=${encodeURIComponent(q)}${extra}`, { headers: { 'x-user-id': userId } });

const click = (body: unknown, userId = 'u1') =>
  fetch(`${base}/click`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-user-id': userId },
    body: JSON.stringify(body),
  });

describe('production mode (no override)', () => {
  beforeEach(() => start(false));

  it('requires x-user-id', async () => {
    expect((await fetch(`${base}/search?q=headphones`)).status).toBe(400);
  });

  it('assigns via the experiment using x-user-id and logs the assignment', async () => {
    const res = await search('wireless headphones', 'u-77');
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(experiment.assign).toHaveBeenCalledWith('u-77');
    expect(body.results.map((r: { position: number }) => r.position)).toEqual([1, 2]);

    const { rows } = await db.query(
      'SELECT variant, exposed, assignment_source, result_ids FROM search_logs WHERE id = $1',
      [body.searchLogId],
    );
    expect(rows[0]).toEqual({
      variant: 'hybrid',
      exposed: true,
      assignment_source: 'flagsmith',
      result_ids: body.results.map((r: { id: number }) => r.id),
    });
  });

  it('hides the variant and ignores ?variant=', async () => {
    assignment = { variant: 'control', exposed: true, source: 'flagsmith' };
    const body = await (await search('wireless headphones', 'u1', '&variant=hybrid')).json();
    expect(body).not.toHaveProperty('variant');
    const { rows } = await db.query('SELECT variant FROM search_logs');
    expect(rows[0].variant).toBe('control');
  });

  it('sends result_clicked with the SAME user id for a click on an exposed search', async () => {
    const { searchLogId, results } = await (await search('wireless headphones', 'u-77')).json();
    const res = await click({ searchLogId, productId: results[0].id, position: 1 }, 'u-77');
    expect(res.status).toBe(201);
    expect(experiment.trackClick).toHaveBeenCalledExactlyOnceWith('u-77');

    const { rows } = await db.query('SELECT variant, position FROM clicks');
    expect(rows).toEqual([{ variant: 'hybrid', position: 1 }]);
  });

  it('stores the click but sends NO conversion when the search was a fallback', async () => {
    assignment = { variant: 'control', exposed: false, source: 'fallback' };
    const { searchLogId, results } = await (await search('wireless headphones')).json();
    expect((await click({ searchLogId, productId: results[0].id, position: 1 })).status).toBe(201);
    expect(experiment.trackClick).not.toHaveBeenCalled();
  });

  it('rejects a click at a position that did not show that product', async () => {
    const { searchLogId, results } = await (await search('wireless headphones')).json();
    expect((await click({ searchLogId, productId: results[0].id, position: 2 })).status).toBe(404);
    expect(experiment.trackClick).not.toHaveBeenCalled();
  });

  it("rejects a click on another user's search", async () => {
    const { searchLogId, results } = await (await search('wireless headphones')).json();
    expect((await click({ searchLogId, productId: results[0].id, position: 1 }, 'someone-else')).status).toBe(404);
    expect(experiment.trackClick).not.toHaveBeenCalled();
  });
});

describe('demo page', () => {
  it('serves public/index.html at /', async () => {
    await start(false);
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('RankWars Shop');
  });
});

describe('GET /dev/products', () => {
  it('does not exist unless simMode is on', async () => {
    await start(false);
    expect((await fetch(`${base}/dev/products`)).status).toBe(404);
  });

  it('lists the catalogue (no variant info) in simMode', async () => {
    server = createApp({ db, experiment, allowVariantOverride: false, simMode: true }).listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const body = await (await fetch(`${base}/dev/products`)).json();
    expect(body).toHaveLength(2);
    expect(Object.keys(body[0]).sort()).toEqual(['category', 'id', 'name', 'salesCount']);
  });
});

describe('development mode (override allowed)', () => {
  beforeEach(() => start(true));

  it('?variant= skips Flagsmith entirely and is logged as a non-exposed override', async () => {
    const body = await (await search('wireless headphones', 'u1', '&variant=control')).json();
    expect(body.variant).toBe('control');
    expect(experiment.assign).not.toHaveBeenCalled();

    const { rows } = await db.query('SELECT exposed, assignment_source FROM search_logs');
    expect(rows[0]).toEqual({ exposed: false, assignment_source: 'override' });
  });

  it('without ?variant= still uses Flagsmith and shows the variant', async () => {
    const body = await (await search('wireless headphones')).json();
    expect(experiment.assign).toHaveBeenCalled();
    expect(body.variant).toBe('hybrid');
  });
});

describe('rate limiting', () => {
  beforeEach(async () => {
    server = createApp({
      db,
      experiment,
      allowVariantOverride: false,
      rateLimit: { windowMs: 60_000, max: 2 },
    }).listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  it('answers normally under the limit, then 429s once it is exceeded', async () => {
    expect((await search('wireless headphones')).status).toBe(200);
    expect((await search('wireless headphones')).status).toBe(200);
    const res = await search('wireless headphones');
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'too many requests, slow down' });
  });

  it('counts /search and /click against the same shared limit, per IP', async () => {
    expect((await search('wireless headphones')).status).toBe(200);
    expect((await search('wireless headphones')).status).toBe(200);
    // Quota (2) is already spent by the two searches above, so even a
    // well-formed click is rejected by the limiter before it reaches the route.
    expect((await click({ searchLogId: 1, productId: 1, position: 1 })).status).toBe(429);
  });
});
