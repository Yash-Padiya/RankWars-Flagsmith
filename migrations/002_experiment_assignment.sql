-- 002: record HOW each search's variant was decided.
-- Flagsmith only counts identities it recorded an exposure for; storing the
-- same fact lets our own report (Phase 3) analyse exactly the same population,
-- and lets /click skip conversions for searches that were not exposures
-- (fallback after a Flagsmith error, or a dev override).

ALTER TABLE search_logs
  ADD COLUMN exposed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN assignment_source TEXT NOT NULL DEFAULT 'override'
    CHECK (assignment_source IN ('flagsmith', 'fallback', 'override'));

-- Defaults existed only to backfill pre-Phase-2 rows (manual ?variant= picks).
-- New rows must state both explicitly.
ALTER TABLE search_logs
  ALTER COLUMN exposed DROP DEFAULT,
  ALTER COLUMN assignment_source DROP DEFAULT;
