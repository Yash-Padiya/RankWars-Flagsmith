# RankWars

**Does ranking search results by popularity make shoppers find what they want?**
RankWars is a product-search API that answers this with a real A/B experiment:
a Flagsmith multivariate flag decides, per user, whether results are ranked by
text relevance alone (**control**) or by relevance + popularity + rating
(**hybrid**). Exposures and clicks are recorded with Flagsmith Experimentation
and cross-checked against the app's own Postgres logs.

Built for the Flagsmith Experimentation Hackathon, Track 01: *Test Something Real*.

## Demo video

https://github.com/user-attachments/assets/c0ce946a-7ac0-4acc-b2ca-b7bb875d879d

Can't see preview! [Click to get high quality video](https://github.com/Yash-Padiya/RankWars-Flagsmith/blob/master/docs/video/rankwars-demo.mp4)

---

## Problem

Text-only search ranks products by how well the words match. In a real catalogue
dozens of products share the same words ("… Wireless Headphones …"), so their
text scores are effectively tied, and the order among them says nothing about
which one people actually want. The product a shopper is looking for can end up
on position 8, where almost nobody clicks.

## Hypothesis

> Ranking with a **hybrid** score (relevance + popularity + rating) increases
> **search-to-click conversion by at least 10%** relative to relevance-only
> ranking, because users find their intended product higher in the results.

| | |
|---|---|
| Unit of randomisation | user (`x-user-id` → Flagsmith identity) |
| Flag | `search_ranking` (multivariate: `control` / `hybrid`, 50/50, 100% rollout) |
| Exposure | recorded by `getExperimentFlag` when a search is served |
| Primary metric | `result_clicked`: share of exposed users with ≥ 1 click |
| Success | relative lift ≥ 10% and statistically significant |

## Results

Live run against the deployed Render service: 300 virtual shoppers,
`npm run simulate -- --users 300 --base-url https://rankwars-flagsmith.onrender.com`,
analysed with `npm run report -- --prefix sim_`:

| Variant | Users | Searches | Clicks | Conversion | Mean click position |
|---|---:|---:|---:|---:|---:|
| control | 140 | 140 | 5 | 3.57% | 3.00 |
| hybrid | 160 | 160 | 23 | **14.37%** | 1.78 |

- Relative lift: **+302.5%** (target was ≥ 10%) → **hypothesis supported**
- Two-proportion z-test: z = 3.21, p = 0.0013
- Assignment split 140 / 160: Flagsmith's 50/50 bucketing behaved as expected
- 300 / 300 searches were real exposures (no fallbacks, no overrides)

![Flagsmith experiment results](docs/screenshots/flagsmith-results.jpg)
*Live "Hybrid search ranking vs relevance-only" experiment in the Flagsmith dashboard: 300 users enrolled, 94% chance Variant_1 is best, +302.5% lift vs control — matching the independent report below.*

`npm run report -- --prefix sim_` output, cross-checking the above against RankWars' own Postgres logs:

```
Exposed traffic per variant (users starting with "sim_"):
┌─────────┬───────────┬───────┬──────────┬────────┬─────────────────┬────────┬─────────────────┬─────────────────────┐
│ (index) │ variant   │ users │ searches │ clicks │ converted_users │ ctr    │ conversion_rate │ mean_click_position │
├─────────┼───────────┼───────┼──────────┼────────┼─────────────────┼────────┼─────────────────┼─────────────────────┤
│ 0       │ 'control' │ 140   │ 140      │ 5      │ 5               │ 0.0357 │ 0.0357          │ 3                   │
│ 1       │ 'hybrid'  │ 160   │ 160      │ 23     │ 23              │ 0.1438 │ 0.1438          │ 1.78                │
└─────────┴───────────┴───────┴──────────┴────────┴─────────────────┴────────┴─────────────────┴─────────────────────┘
Hybrid vs control (per-user conversion):
┌──────────────────────────┬────────────┐
│ (index)                  │ Values     │
├──────────────────────────┼────────────┤
│ control conversion       │ '3.57%'    │
│ hybrid conversion        │ '14.37%'   │
│ relative lift            │ '302.5%'   │
│ z score                  │ '3.21'     │
│ p-value (two-sided)      │ '0.0013'   │
│ hypothesis (lift >= 10%) │ 'lift met' │
└──────────────────────────┴────────────┘
```

![RankWars Shop demo search page](docs/screenshots/demo-page.jpg)
*Live demo page on the deployed service, showing a real "wireless headphones" search.*

**How to read this honestly:** the traffic is simulated, so the size of the lift
depends on the demand model (see [Simulator](#traffic-simulator)). What the
experiment shows is *where* hybrid helps: shoppers whose intent follows
popularity. For niche intent it is no better than control.

---

## Architecture

```mermaid
flowchart LR
    U[Browser demo page<br/>or simulator] -- "GET /search<br/>x-user-id" --> API[Express API]
    U -- "POST /click<br/>x-user-id" --> API
    API -- "getExperimentFlag('search_ranking', userId)" --> FS[(Flagsmith<br/>flags + events)]
    API -- "trackEvent('result_clicked', userId)" --> FS
    API -- "control: ts_rank<br/>hybrid: weighted score" --> PG[(PostgreSQL 16<br/>products, search_logs, clicks)]
    FS --> WH[(Warehouse)] --> DASH[Flagsmith<br/>experiment results]
    PG --> REP[npm run report<br/>independent cross-check]
```

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant F as Flagsmith SDK
    participant D as Postgres
    C->>A: GET /search?q=… (x-user-id: u1)
    A->>F: getExperimentFlag("search_ranking", "u1")
    Note right of F: evaluates flag AND buffers<br/>$flag_exposure for u1
    F-->>A: Flag { value: "hybrid", experiment.inExperiment }
    A->>D: hybridRanker(q), INSERT search_logs (variant, exposed, result_ids)
    A-->>C: { searchLogId, results[position] } (variant not returned)
    C->>A: POST /click { searchLogId, productId, position } (x-user-id: u1)
    A->>D: INSERT clicks only if result_ids[position] = productId AND same user
    A->>F: trackEvent("result_clicked", { identifier: "u1" })
    Note right of F: batched, flushed every ~10s<br/>and on SIGINT/SIGTERM
```

## Database schema

Plain SQL migrations in [`migrations/`](migrations/), no ORM.

```mermaid
erDiagram
    products ||--o{ clicks : "clicked"
    search_logs ||--o{ clicks : "from search"
    products {
        serial id PK
        text name
        text description
        text category
        numeric price
        numeric rating "numeric(2,1)"
        int sales_count
        timestamptz created_at
        tsvector search_vector "generated: name A, category B, description C; GIN index"
    }
    search_logs {
        bigserial id PK
        text user_id
        text query
        text variant "control | hybrid"
        int_array result_ids "exact ordered list shown"
        boolean exposed "Flagsmith recorded an exposure"
        text assignment_source "flagsmith | fallback | override"
        timestamptz created_at
    }
    clicks {
        bigserial id PK
        text user_id
        bigint search_log_id FK
        int product_id FK
        int position "1..10"
        text variant "copied from search_logs, never from client"
        timestamptz created_at
    }
```

## The two rankers

Both are one parameterised SQL query returning the top 10 ([`src/rankers/`](src/rankers/)).

**Control:** Postgres full-text relevance only:

```sql
SELECT … , ts_rank(p.search_vector, q) AS score
FROM products p, websearch_to_tsquery('english', $1) AS q
WHERE p.search_vector @@ q
ORDER BY score DESC, p.id ASC LIMIT 10
```

- `search_vector` is a stored generated column: words are stemmed ("Headphones" → `headphon`)
  and weighted name **A** > category **B** > description **C**.
- `websearch_to_tsquery` safely parses free text (`wireless headphones` → `wireless & headphon`).
- `@@` filters to matches using the GIN index; `ts_rank` scores them; `id` breaks ties deterministically.

**Hybrid:** each signal is normalised to 0..1 *within the products that matched the query*,
then weighted ([`src/config/ranking.ts`](src/config/ranking.ts)):

```
score = 0.6 · ts_rank / max(ts_rank)
      + 0.3 · ln(1 + sales_count) / max(ln(1 + sales_count))
      + 0.1 · rating / 5
```

- Normalising stops any one signal dominating (raw `ln(sales)` is ~0–10, `ts_rank` ~0–1).
- `ln` damps the long tail: 25,000 sales is not 100× better than 250.
- Only text matches are candidates: popularity re-orders relevant results, it never adds irrelevant ones.
  A test proves a 50,000-sale product matching only in its description stays below a 3-sale product
  matching in its name.

## How Flagsmith is used

| Piece | Where | What |
|---|---|---|
| SDK client | [`src/flagsmith.ts`](src/flagsmith.ts) | One instance, server-side key, `enableEvents: true`, 2 s timeout, optional self-hosted `apiUrl` / `eventsApiUrl` |
| Flag | `search_ranking` | Multivariate: base value `control`, variation `hybrid` |
| **Exposure** | [`src/experiment.ts`](src/experiment.ts) `assign()` | `getExperimentFlag('search_ranking', userId)` on every `/search`, which evaluates and records the exposure in one call |
| **Conversion** | [`src/http/clickRoute.ts`](src/http/clickRoute.ts) | `trackEvent('result_clicked', { identifier: userId })` after a validated click |
| Metric | Flagsmith dashboard | Event name `result_clicked` (case-sensitive, must match exactly) |
| Rollout | Flagsmith experiment | 50/50 split, 100% of identities |
| Shutdown | [`src/server.ts`](src/server.ts) | `flagsmith.close()` on SIGINT/SIGTERM flushes buffered events |

Design decisions worth knowing:

- **Same identifier for exposure and conversion.** Flagsmith joins events per identity. `x-user-id`
  is the only source for both, and the click SQL only matches a search owned by the same user,
  so the identifiers provably match.
- **Safe fallback.** If Flagsmith errors, times out, returns a default/disabled flag or an unknown
  value, the user gets `control`, a warning is logged and search keeps working.
- **No polluted conversions.** `search_logs.exposed` records whether Flagsmith counted an exposure.
  Clicks on fallback or dev-override searches are stored locally but **not** sent as `result_clicked`,
  otherwise they would credit an arm the user never saw.
- **Variant is invisible to clients in production.** `?variant=` overrides and the `variant` field in
  responses exist only with `NODE_ENV=development`.

## Traffic simulator

[`scripts/simulate.ts`](scripts/simulate.ts) runs virtual shoppers against the **real API over HTTP**.
For each shopper:

1. New identity `sim_<uuid>`, which Flagsmith assigns to an arm.
2. Pick a category, then a target product in it: **70%** chosen in proportion to `sales_count`
   (popular items are wanted more), **30%** uniformly (niche intent).
3. Search a broad category query (e.g. `wireless headphones`), never the product name.
4. If the target is in the top 10 at position *p*, click with probability
   `[0.60, 0.40, 0.30, 0.22, 0.16, 0.12, 0.09, 0.07, 0.05, 0.04][p-1]`, otherwise no click.
5. Random 50–300 ms delay between shoppers.

All probabilities are in `CONFIG` in [`scripts/simConfig.ts`](scripts/simConfig.ts), shared with the
expected-value calculation below.

### Why it is fair, not rigged

- **It cannot know the arm.** The API never returns the variant in production mode, the simulator
  never sends `?variant=`, and it **aborts** if a response contains a `variant` field.
- **Identical behaviour in both arms.** Category, target and query are chosen before searching, from
  the catalogue only. The only thing read from the response is the target's *position*; click
  probability depends only on that position.
- **Every target is findable.** Each broad query matches every product in its category, so "not in the
  top 10" is purely a ranking outcome.
- **The one favourable assumption is explicit and testable.** Expected conversion on the seeded data
  (computed exactly by enumerating every category × query × target):

  | Expected conversion | control | hybrid |
  |---|---:|---:|
  | popular-intent shoppers | 2.90% | 23.25% |
  | niche-intent shoppers | 3.42% | 3.35% |
  | overall (70/30 mix) | 3.06% | 17.28% |

  Reproduce with `npm run expected` (no randomness, no Flagsmith: it runs both rankers on the seeded
  catalogue). Hybrid wins only when demand follows popularity: `npm run expected -- --popular-share 0`
  shows no lift, and `npm run simulate -- --popular-share 0` confirms it with live traffic.
- **Two independent measurements.** Flagsmith computes results from its own events; `npm run report`
  recomputes them from Postgres, using the same population (exposed searches only).

### Cross-check report

`npm run report [-- --prefix sim_]` prints, per variant: unique users, searches, clicks, CTR,
per-user conversion, mean click position, then relative lift and a two-proportion z-test.
It also lists excluded traffic (fallbacks, overrides) so nothing is silently dropped.

---

## Setup

Requirements: Node 20+, Docker.

```bash
npm install
cp .env.example .env          # then set FLAGSMITH_SERVER_KEY
npm run db:up                 # Postgres 16 on localhost:5433 (+ rankwars_test DB)
npm run migrate
npm run seed                  # 600 products, deterministic (fixed faker seed)
npm test                      # unit + API tests against a real Postgres test DB
npm run dev                   # http://localhost:3000
```

Open <http://localhost:3000> for the demo search page.

### Flagsmith setup

1. Create a project and environment; connect a **warehouse** (events are rejected without one).
2. Create multivariate feature `search_ranking`: base value `control`, variation `hybrid`.
3. Create metric with event name `result_clicked`.
4. Create an experiment on `search_ranking` with that metric, 50/50 split, 100% rollout, and **start** it.
5. Copy the environment's **server-side key** (`ser.…`) into `.env`.

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `TEST_DATABASE_URL` | tests | Separate DB used by `npm test` |
| `PORT` | no (3000) | HTTP port |
| `NODE_ENV` | no (development) | `development` enables `?variant=` and shows the variant; use `production` for experiments |
| `FLAGSMITH_SERVER_KEY` | yes | Server-side environment key |
| `FLAGSMITH_API_URL` | self-hosted only | e.g. `https://flagsmith.example.com/api/v1/` |
| `FLAGSMITH_EVENTS_URL` | self-hosted only | Events ingestion URL |
| `SIM_MODE` | no (false) | `true` enables `GET /dev/products` for the simulator |

### Run the experiment with simulated traffic

```bash
# terminal 1: production mode (variant hidden, no override) + simulator endpoint
NODE_ENV=production SIM_MODE=true npm start
#   PowerShell: $env:NODE_ENV='production'; $env:SIM_MODE='true'; npm start

# terminal 2
npm run simulate -- --users 300 --concurrency 5 --base-url http://localhost:3000
npm run report -- --prefix sim_
```

Stop the server with Ctrl+C to flush buffered events immediately; Flagsmith refreshes results
every few minutes.

## API

| Method | Path | Notes |
|---|---|---|
| `GET` | `/search?q=…` | Header `x-user-id` required. Returns `{ searchLogId, results: [{ position, id, name, category, price, rating, salesCount, score }] }` |
| `POST` | `/click` | Header `x-user-id`. Body `{ searchLogId, productId, position }`. `201`, or `404` if that product wasn't shown at that position to that user |
| `GET` | `/health` | Checks the DB connection |
| `GET` | `/dev/products` | Only when `SIM_MODE=true` |
| `GET` | `/` | Demo page (`public/index.html`) |

## Project structure

```
migrations/          001_init.sql, 002_experiment_assignment.sql
public/index.html    demo search page (vanilla JS)
scripts/             migrate, seed, simulate (+ simLib, simConfig), report, expected
src/config/          ranking weights
src/rankers/         controlRanker, hybridRanker
src/http/            search, click, dev routes
src/experiment.ts    exposure + conversion logic, fallbacks
src/flagsmith.ts     SDK client
tests/               rankers, experiment, API, simulator logic
```

## Limitations

- Traffic is simulated; the absolute lift reflects the demand model. Real traffic would test the
  70/30 popularity assumption itself.
- One search per shopper, so CTR and per-user conversion coincide.
- `ts_rank` saturates on short, similar product names, which is exactly why control's tie order is
  uninformative. A stronger baseline (e.g. BM25) would narrow the gap.
- 600 synthetic products; weights were chosen by reasoning, not tuned.

---

## Deploying to Render

Prerequisite: the code in a Git repository Render can access (GitHub, GitLab or Bitbucket).

**1. Postgres.** Render dashboard → *New → PostgreSQL* (version 16). Copy its **Internal Database URL**.

**2. Web service.** *New → Web Service* → connect the repository:

| Setting | Value |
|---|---|
| Runtime | Node |
| Build command | `npm ci --include=dev` (`tsx` and the seed's `faker` are dev dependencies) |
| Pre-deploy command | `npm run migrate` |
| Start command | `npm start` |
| Health check path | `/health` |

**3. Environment variables** on the web service:

| Variable | Value |
|---|---|
| `DATABASE_URL` | the Internal Database URL (no SSL needed on Render's private network) |
| `NODE_ENV` | `production` |
| `FLAGSMITH_SERVER_KEY` | your `ser.…` key (mark as secret) |
| `SIM_MODE` | `false` (set `true` only while running the simulator) |

`PORT` is provided by Render automatically.

**4. Seed once** from the service's *Shell* tab: `npm run seed`.
⚠️ Seeding truncates `search_logs` and `clicks`, so never run it during an experiment.

**5. Simulate (optional)** from your machine: temporarily set `SIM_MODE=true`, then
`npm run simulate -- --users 300 --base-url https://rankwars-flagsmith.onrender.com`.

Render sends `SIGTERM` on deploys and restarts; the server's shutdown handler flushes buffered
Flagsmith events before exiting.

---

## License

[MIT](LICENSE)
