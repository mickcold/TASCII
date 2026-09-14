-- Sample data so the scaffold has something to show on first run.
-- Sizes follow your own scale from TASCII components.txt:
-- final = 10, coding hw = 7-8, email = 1.
--
-- Due dates are relative to whenever you run this, not hard-coded. Fixed dates
-- go stale: seeded with real June dates, this file made every task months
-- overdue and every payout deeply negative the moment you ran it in September.

INSERT INTO task (title, category, due_date, is_daily, priority, size) VALUES
  ('HW#2 - Machine Learning',  'School',   date('now',  '+7 days'), 0, 5, 7),
  ('Lab writeup - Physics II', 'School',   date('now',  '+9 days'), 0, 4, 5),
  ('Read ch. 8-9',             'School',   date('now', '+13 days'), 0, 3, 3),
  ('Renew car registration',   'Personal', date('now', '+22 days'), 0, 4, 2),
  ('Email the TA back',        'School',   date('now',  '-2 days'), 0, 2, 1);

INSERT INTO task (title, category, due_date, is_daily, priority, size) VALUES
  ('Clean house',              'Personal', NULL,                     1, 3, 4);

INSERT INTO reward (name, cost) VALUES
  ('1 hr free time',  1000),
  ('Substance use',    150),
  ('Dine out',         150),
  ('Day off',          700),
  ('2 eps of a show',   75);

-- An opening balance and a few past purchases, so /balance and the history
-- panel have something real to return.
INSERT INTO ledger (delta, kind, label, reward_id, at) VALUES
  ( 3157, 'earn',  'opening balance', NULL, datetime('now', '-18 days')),
  (-1000, 'spend', '1 hr free time',     1, datetime('now', '-13 days')),
  (  -75, 'spend', '2 eps of a show',    5, datetime('now', '-11 days')),
  ( -150, 'spend', 'Dine out',           3, datetime('now',  '-9 days')),
  ( -150, 'spend', 'Substance use',      2, datetime('now',  '-7 days')),
  ( -700, 'spend', 'Day off',            4, datetime('now',  '-6 days'));
