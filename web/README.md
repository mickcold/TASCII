# TASCII — web rewrite

The React + Cloudflare version of the Python app in the parent folder. Right now
it's a thin vertical slice: enough of the path is wired up that everything else
is an edit to something that already runs.

## Running it

```bash
npm install
npx wrangler d1 migrations apply tascii --local   # first time only
npm run dev
```

Then `http://127.0.0.1:8787/tasks`.

Everything runs locally against a simulated D1 (a SQLite file under
`.wrangler/`). No Cloudflare account needed until you deploy.

## What works

| | |
|---|---|
| `GET /tasks` | Open tasks, with points computed server-side |
| `POST /tasks` | Add a task; returns it with what it pays |
| `PATCH /tasks/:id` | Change only the fields you send |
| `DELETE /tasks/:id` | Drop a task, no points paid |
| `GET /balance` | `SUM(delta)` over the ledger |
| `POST /tasks/complete` | `{"ids":[1,5]}` — bank tasks, all-or-nothing |
| `GET /rewards` | The shop, each item flagged affordable or not |
| `POST /rewards/redeem` | `{"ids":[3,5]}` — buy rewards, charge points |
| `GET /ledger?limit=6` | Recent purchases, newest first |
| `POST /ledger/:id/refund` | Give the points back |

All ten endpoints are built. The React front end is not.

**Deleting is not completing.** `DELETE` writes nothing to the ledger — it's
giving up on a task, and it pays zero. Only `/tasks/complete` awards points.

A `PATCH` validates against the record *as it will end up*, not just the fields
you sent. Turning on `is_daily` for a task that already has a deadline is
rejected, because the merged row would break the table's CHECK constraint —
clear the deadline in the same request:

```bash
curl -X PATCH http://127.0.0.1:8787/tasks/3   -H 'content-type: application/json'   -d '{"is_daily":true,"due_date":null}'
```

Unknown field names are rejected rather than ignored, so a typo like
`prioirty` fails loudly instead of returning 200 having changed nothing.

## The shop

`redeem` writes **one ledger row per reward**, not a single combined charge, so
each purchase can be refunded on its own afterwards.

A refund writes a new `+cost` row pointing at the original through
`refund_of` — it never edits or deletes the purchase, so the history stays
honest about what happened and in what order. `GET /ledger` computes
`refundable` rather than storing it: a purchase qualifies when it's among the
newest `UNDO_WINDOW` (5) spends **and** nothing already points at it.

The `UNIQUE INDEX` on `refund_of` is the real guard against a double refund;
the check in the handler exists only to return a readable message instead of a
constraint violation. Two simultaneous clicks still cannot pay you twice.

```bash
curl http://127.0.0.1:8787/rewards
curl -X POST http://127.0.0.1:8787/rewards/redeem   -H 'content-type: application/json' -d '{"ids":[3,5]}'
curl -X POST http://127.0.0.1:8787/ledger/7/refund
```

**One known limit.** `redeem` checks the balance and then writes, which is not
a single atomic step. For one person using one browser that is fine; if this
ever became multi-user it would need a real transaction.

```bash
curl http://127.0.0.1:8787/tasks
curl -X POST http://127.0.0.1:8787/tasks/complete \
  -H 'content-type: application/json' -d '{"ids":[1]}'
```

## Three things worth knowing

**Points are never stored.** `task` has no `PointValue` column. Storing it means
a number that goes stale the moment you edit the due date. `src/points.ts`
computes it on read; the ledger records what was actually paid at the moment you
banked it.

**Points are never trusted from the browser.** `/tasks/complete` takes only ids
and recomputes from the stored row. If it accepted a point value, the dev
console could award you anything.

**Completing is one batch.** `env.DB.batch()` writes the ledger rows and clears
the tasks as a single unit. Without it, a failure halfway through could delete a
task you were never paid for.

## Daily vs one-off

A task with `is_daily = 1` resets on completion instead of being deleted, and
pays `DAILY_FACTOR` (currently half) of its normal value. `last_done` stops it
being claimed twice in one day. One-off tasks are deleted; the ledger row keeps
the receipt, which is why it copies the title into `label`.

## The formula

Ported from `../task.py`:

```
points = (size * 30) + (priority^2 * days_early)
```

Three constants in `src/points.ts` are *not* from the original and are marked
`ADDED`. Each is one line to change or neutralise.

| Constant | Why | Off switch |
|---|---|---|
| `EARLY_CAP_DAYS` | Stops a task due next year paying 9000 points | `Infinity` |
| `DAILY_FACTOR` | "daily tasks give less points" didn't say how much less | `1` |
| `LATE_FLOOR` | Stops late work going negative | `-Infinity` |

`LATE_FLOOR` is the one with teeth. Uncapped, the penalty crosses zero at
`(size * 30) / priority^2` days late — about 8 days for a big assignment — and
keeps falling, so a month-old task cost hundreds of points to finish and
deleting it was strictly better than doing it. With the floor, lateness still
burns the whole early-bird bonus and can erode the base to nothing, but
finishing is never worse than walking away.

```
size 7, priority 5:   on time 210 | 5d early 335 | 8d late 10 | 30d late 0
```

## Before the first deploy

`wrangler.toml` has a placeholder `database_id`. Run `wrangler d1 create tascii`
and paste in the real one — local dev never reads it.
