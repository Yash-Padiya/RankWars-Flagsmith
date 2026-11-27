-- 001_init: products catalogue + experiment logging tables.

CREATE TABLE products (
  id           SERIAL PRIMARY KEY,
  name         TEXT          NOT NULL,
  description  TEXT          NOT NULL,
  category     TEXT          NOT NULL,
  price        NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  rating       NUMERIC(2,1)  NOT NULL CHECK (rating BETWEEN 0 AND 5),
  sales_count  INT           NOT NULL DEFAULT 0 CHECK (sales_count >= 0),
  created_at   TIMESTAMPTZ   NOT NULL DEFAULT now(),
  -- Generated + STORED: Postgres keeps it in sync on every INSERT/UPDATE,
  -- so the app can never forget to refresh it.
  -- Weights: a word in the name (A) counts more than in the category (B),
  -- which counts more than a passing mention in the description (C).
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(name, '')),        'A') ||
    setweight(to_tsvector('english', coalesce(category, '')),    'B') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'C')
  ) STORED
);

-- GIN = inverted index (word -> rows), which is what makes `search_vector @@ query` fast.
CREATE INDEX products_search_vector_idx ON products USING GIN (search_vector);

-- One row per search request. `variant` is stored so the experiment can be
-- analysed from our own data, independent of Flagsmith.
-- result_ids keeps the exact ordered list shown, so a click can be verified
-- against what the user actually saw (result_ids[position] = product_id).
CREATE TABLE search_logs (
  id          BIGSERIAL PRIMARY KEY,
  user_id     TEXT        NOT NULL,
  query       TEXT        NOT NULL,
  variant     TEXT        NOT NULL CHECK (variant IN ('control', 'hybrid')),
  result_ids  INT[]       NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX search_logs_user_id_idx ON search_logs (user_id);
CREATE INDEX search_logs_variant_idx ON search_logs (variant);

CREATE TABLE clicks (
  id             BIGSERIAL PRIMARY KEY,
  user_id        TEXT        NOT NULL,
  search_log_id  BIGINT      NOT NULL REFERENCES search_logs (id) ON DELETE CASCADE,
  product_id     INT         NOT NULL REFERENCES products (id)    ON DELETE CASCADE,
  position       INT         NOT NULL CHECK (position BETWEEN 1 AND 10),
  variant        TEXT        NOT NULL CHECK (variant IN ('control', 'hybrid')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX clicks_search_log_id_idx ON clicks (search_log_id);
CREATE INDEX clicks_variant_idx ON clicks (variant);
