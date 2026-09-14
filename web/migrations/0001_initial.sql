-- TASCII schema.
--
-- Two things to notice if you're coming from tasky_data.db:
--
--   1. There is no PointValue column. Points are derived from size, priority
--      and how early you finish, so storing them would mean a stored value
--      that silently goes stale the moment you edit a task. The Worker
--      computes them on read; the ledger records what was actually paid.
--
--   2. D1 is SQLite, so there is no DATETIME and no BOOLEAN type. Dates are
--      ISO-8601 TEXT (sorts correctly as a string) and flags are INTEGER 0/1.

CREATE TABLE task (
  id        INTEGER PRIMARY KEY,
  title     TEXT    NOT NULL,
  category  TEXT    NOT NULL,                      -- plain text, e.g. 'School'
  due_date  TEXT,                                  -- 'YYYY-MM-DD', NULL = no deadline
  is_daily  INTEGER NOT NULL DEFAULT 0,            -- 1 = resets instead of being deleted
  last_done TEXT,                                  -- 'YYYY-MM-DD'; stops a daily task
                                                   -- being claimed twice in one day
  priority  INTEGER NOT NULL CHECK (priority BETWEEN 1 AND 5),
  size      INTEGER NOT NULL CHECK (size     BETWEEN 1 AND 10),

  CHECK (is_daily = 0 OR due_date IS NULL)         -- a daily task has no deadline
);

CREATE TABLE reward (
  id     INTEGER PRIMARY KEY,
  name   TEXT    NOT NULL,
  cost   INTEGER NOT NULL CHECK (cost > 0),
  active INTEGER NOT NULL DEFAULT 1
);

-- Every point that has ever moved, as one row. balance = SUM(delta).
CREATE TABLE ledger (
  id        INTEGER PRIMARY KEY,
  delta     INTEGER NOT NULL,                      -- + earned, - spent
  kind      TEXT    NOT NULL CHECK (kind IN ('earn','spend','refund')),
  label     TEXT    NOT NULL,                      -- the task or reward name, copied in:
                                                   -- the task row is gone after completion
  reward_id INTEGER REFERENCES reward(id),
  refund_of INTEGER REFERENCES ledger(id),         -- set on a refund, points at the spend
  at        TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Enforces "refund once" in the database rather than in application code, so a
-- double-click or a retried request can't pay you twice for the same purchase.
CREATE UNIQUE INDEX ledger_refund_once
  ON ledger(refund_of) WHERE refund_of IS NOT NULL;

CREATE INDEX ledger_recent ON ledger(at DESC);
