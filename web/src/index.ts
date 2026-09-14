/**
 * TASCII Worker -- the thin vertical slice.
 *
 * Implemented:  GET    /tasks          list, with points computed server-side
 *               POST   /tasks          add a task, validated
 *               PATCH  /tasks/:id      edit the fields you send
 *               DELETE /tasks/:id      drop a task, no points paid
 *               GET    /balance        SUM(delta) over the ledger
 *               POST   /tasks/complete bank N tasks, all-or-nothing
 *               GET    /rewards        the shop, with affordability
 *               POST   /rewards/redeem buy N rewards, one ledger row each
 *               GET    /ledger         recent purchases for RECENT
 *               POST   /ledger/:id/refund  give the points back
 */
import { pointsFor, isClaimable, todayISO, type TaskRow } from './points';

export interface Env {
  DB: D1Database;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

/** Every column the points formula needs. Kept in one place so a schema
 *  change can't leave one query selecting a stale set of columns. */
const TASK_COLUMNS =
  'id, title, category, due_date, is_daily, last_done, priority, size';

// ---------------------------------------------------------------- validation
// The table has CHECK constraints, so bad values never reach the database
// either way -- but a constraint violation surfaces as a 500 with a SQLite
// message in it. Checking here turns that into a 400 that says what to fix.

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const LETTER = /\p{L}/u;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

interface TaskFields {
  title: string;
  category: string;
  due_date: string | null;
  is_daily: number;
  priority: number;
  size: number;
}

function intInRange(
  value: unknown, min: number, max: number, name: string, errors: string[]
): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n)) {
    errors.push(`${name} is required and must be a whole number`);
    return min;
  }
  if ((n as number) < min || (n as number) > max) {
    errors.push(`${name} must be between ${min} and ${max}, got ${n}`);
    return min;
  }
  return n as number;
}

/** One reader per editable field, so POST and PATCH can never drift apart on
 *  what counts as a valid value. */
const READERS = {
  title: (raw: unknown, errors: string[]): string => {
    const v = typeof raw === 'string' ? raw.trim() : '';
    if (!v) errors.push('title is required');
    else if (v.length > 120) errors.push('title must be 120 characters or fewer');
    return v;
  },

  // Categories are plain text -- 'School', 'Personal'. The group headers on
  // the task list are drawn straight from this, and the list is laid out in a
  // fixed-width grid, so an over-long name would push the columns around.
  category: (raw: unknown, errors: string[]): string => {
    const v = typeof raw === 'string' ? raw.trim() : '';
    if (!v) errors.push('category is required');
    else if (v.length > 24) errors.push('category must be 24 characters or fewer');
    // Emoji first: they contain no letters, so the letters check would
    // otherwise swallow this and report something less useful than the rule.
    else if (PICTOGRAPHIC.test(v)) errors.push('category must be plain text, not an emoji');
    else if (!LETTER.test(v)) errors.push('category must contain letters');
    return v;
  },

  due_date: (raw: unknown, errors: string[]): string | null => {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw !== 'string' || !ISO_DATE.test(raw)) {
      errors.push('due_date must look like YYYY-MM-DD');
      return null;
    }
    // Date.parse does NOT reject an impossible day -- '2026-02-31' silently
    // rolls over to March 3rd rather than returning NaN. Formatting it back
    // and comparing is what actually catches that.
    const parsed = new Date(`${raw}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
      errors.push(`due_date ${raw} is not a real date`);
      return null;
    }
    return raw;
  },

  is_daily: (raw: unknown): number => (raw === true || raw === 1 ? 1 : 0),

  priority: (raw: unknown, errors: string[]): number => intInRange(raw, 1, 5, 'priority', errors),
  size: (raw: unknown, errors: string[]): number => intInRange(raw, 1, 10, 'size', errors),
};

const EDITABLE = Object.keys(READERS) as (keyof TaskFields)[];

/** Mirrors the CHECK constraint in 0001_initial.sql: a daily task recurs, so a
 *  deadline on it would never mean anything. Checked against the record as it
 *  will end up, which for a PATCH means merged with what's already stored --
 *  sending is_daily on its own can collide with a due_date you set weeks ago. */
function checkDaily(f: Pick<TaskFields, 'is_daily' | 'due_date'>, errors: string[]) {
  if (f.is_daily && f.due_date) {
    errors.push('a daily task cannot have a due_date; send "due_date": null in the same request to clear it');
  }
}

function parseNewTask(body: Record<string, unknown>): TaskFields | string[] {
  const errors: string[] = [];
  const f: TaskFields = {
    title: READERS.title(body.title, errors),
    category: READERS.category(body.category, errors),
    due_date: READERS.due_date(body.due_date, errors),
    is_daily: READERS.is_daily(body.is_daily),
    priority: READERS.priority(body.priority, errors),
    size: READERS.size(body.size, errors),
  };
  checkDaily(f, errors);
  return errors.length ? errors : f;
}

/**
 * A PATCH changes only the fields it names. Anything absent keeps its stored
 * value; `"due_date": null` explicitly clears the deadline.
 */
function parsePatch(
  body: Record<string, unknown>, existing: TaskRow
): { changes: Partial<TaskFields> } | string[] {
  const errors: string[] = [];

  // A typo'd field name would otherwise be silently ignored and come back 200,
  // looking like the edit worked.
  const unknown = Object.keys(body).filter((k) => !EDITABLE.includes(k as keyof TaskFields));
  if (unknown.length) {
    errors.push(`unknown field${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`
      + ` (editable: ${EDITABLE.join(', ')})`);
  }

  const changes: Record<string, unknown> = {};
  for (const key of EDITABLE) {
    if (key in body) changes[key] = READERS[key](body[key], errors);
  }
  if (Object.keys(changes).length === 0 && errors.length === 0) {
    errors.push(`nothing to update; send at least one of: ${EDITABLE.join(', ')}`);
  }

  checkDaily({ ...existing, ...changes } as TaskFields, errors);
  return errors.length ? errors : { changes: changes as Partial<TaskFields> };
}

/** GET /tasks -- every open task, with what it currently pays. */
async function listTasks(env: Env) {
  const today = todayISO();
  const { results } = await env.DB.prepare(
    `SELECT ${TASK_COLUMNS}
       FROM task
   ORDER BY category, due_date IS NULL, due_date, priority DESC`
  ).all<TaskRow>();

  const tasks = results.map((t) => ({
    ...t,
    is_daily: Boolean(t.is_daily),
    points: pointsFor(t, today),
    claimable: isClaimable(t, today),
  }));

  return json({ today, count: tasks.length, tasks });
}

/** GET /balance -- the ledger is the only source of truth for points. */
async function getBalance(env: Env) {
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(delta), 0) AS balance FROM ledger`
  ).first<{ balance: number }>();

  return json({ balance: row?.balance ?? 0 });
}

// ---------------------------------------------------------------- shop
/** How many of the newest purchases can still be undone. The task list shows
 *  one row past this so the edge of the window is visible on screen. */
const UNDO_WINDOW = 5;

const balanceOf = async (env: Env) =>
  (await env.DB.prepare(`SELECT COALESCE(SUM(delta), 0) AS balance FROM ledger`)
    .first<{ balance: number }>())?.balance ?? 0;

/** GET /rewards -- the shop, with what you can currently afford. */
async function listRewards(env: Env) {
  const balance = await balanceOf(env);
  const { results } = await env.DB.prepare(
    `SELECT id, name, cost FROM reward WHERE active = 1 ORDER BY cost DESC`
  ).all<{ id: number; name: string; cost: number }>();

  return json({
    balance,
    count: results.length,
    rewards: results.map((r) => ({ ...r, affordable: r.cost <= balance })),
  });
}

/**
 * POST /rewards/redeem  { "ids": [3, 5] }
 *
 * One ledger row per reward rather than a single combined charge, so each
 * purchase can be refunded on its own later.
 */
async function redeemRewards(request: Request, env: Env) {
  let body: { ids?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Body must be JSON.' }, 400);
  }

  const ids = Array.isArray(body.ids)
    ? body.ids.filter((n): n is number => Number.isInteger(n))
    : [];
  if (ids.length === 0) {
    return json({ error: 'Send { "ids": [...] } with at least one reward id.' }, 400);
  }

  const holes = ids.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT id, name, cost FROM reward WHERE active = 1 AND id IN (${holes})`
  ).bind(...ids).all<{ id: number; name: string; cost: number }>();

  if (results.length === 0) return json({ error: 'No such rewards.' }, 404);

  const missing = ids.filter((id) => !results.some((r) => r.id === id));
  const total = results.reduce((sum, r) => sum + r.cost, 0);
  const balance = await balanceOf(env);

  if (total > balance) {
    return json({
      error: 'Not enough points.',
      cost: total, balance, shortfall: total - balance,
    }, 409);
  }

  // Single-user app: nothing else is spending between the check above and the
  // writes below. If that ever stops being true this needs a real transaction.
  await env.DB.batch(results.map((r) =>
    env.DB.prepare(
      `INSERT INTO ledger (delta, kind, label, reward_id) VALUES (?, 'spend', ?, ?)`
    ).bind(-r.cost, r.name, r.id)
  ));

  return json({
    bought: results,
    missing,
    spent: total,
    balance: await balanceOf(env),
  });
}

/**
 * GET /ledger?limit=6 -- recent purchases, newest first, for the RECENT panel.
 *
 * `refundable` is computed, not stored: a purchase qualifies when it sits in
 * the newest UNDO_WINDOW spends and nothing already points at it.
 */
async function listLedger(url: URL, env: Env) {
  const asked = Number(url.searchParams.get('limit') ?? UNDO_WINDOW + 1);
  const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, 50) : UNDO_WINDOW + 1;

  const { results } = await env.DB.prepare(
    `SELECT l.id, l.delta, l.label, l.reward_id, l.at,
            (r.id IS NOT NULL) AS refunded
       FROM ledger l
  LEFT JOIN ledger r ON r.refund_of = l.id
      WHERE l.kind = 'spend'
   ORDER BY l.at DESC, l.id DESC
      LIMIT ?`
  ).bind(limit).all<{
    id: number; delta: number; label: string;
    reward_id: number | null; at: string; refunded: number;
  }>();

  return json({
    balance: await balanceOf(env),
    undo_window: UNDO_WINDOW,
    purchases: results.map((row, i) => ({
      ...row,
      refunded: Boolean(row.refunded),
      refundable: i < UNDO_WINDOW && !row.refunded,
    })),
  });
}

/**
 * POST /ledger/:id/refund -- give the points back.
 *
 * Writes a new +cost row pointing at the original through refund_of. The
 * purchase is never edited or deleted, so the history stays honest about what
 * happened and in what order.
 */
async function refundPurchase(id: number, env: Env) {
  const spend = await env.DB.prepare(
    `SELECT id, delta, label, reward_id, kind FROM ledger WHERE id = ?`
  ).bind(id).first<{
    id: number; delta: number; label: string; reward_id: number | null; kind: string;
  }>();

  if (!spend) return json({ error: `No ledger row with id ${id}.` }, 404);
  if (spend.kind !== 'spend') {
    return json({ error: `Ledger row ${id} is a '${spend.kind}' row, not a purchase.` }, 409);
  }

  const already = await env.DB.prepare(`SELECT id FROM ledger WHERE refund_of = ?`)
    .bind(id).first<{ id: number }>();
  if (already) {
    return json({ error: `Purchase ${id} was already refunded.`, refund_id: already.id }, 409);
  }

  const { results: recent } = await env.DB.prepare(
    `SELECT id FROM ledger WHERE kind = 'spend' ORDER BY at DESC, id DESC LIMIT ?`
  ).bind(UNDO_WINDOW).all<{ id: number }>();

  if (!recent.some((r) => r.id === id)) {
    return json({
      error: `Purchase ${id} has aged out; only the newest ${UNDO_WINDOW} can be undone.`,
    }, 409);
  }

  // The UNIQUE INDEX on refund_of is the real guard -- the check above is only
  // there to give a readable message. Two simultaneous clicks still cannot
  // produce two refunds.
  await env.DB.prepare(
    `INSERT INTO ledger (delta, kind, label, reward_id, refund_of)
          VALUES (?, 'refund', ?, ?, ?)`
  ).bind(-spend.delta, spend.label, spend.reward_id, spend.id).run();

  return json({
    refunded: { id: spend.id, label: spend.label, returned: -spend.delta },
    balance: await balanceOf(env),
  });
}

/**
 * POST /tasks  { "title", "category", "priority", "size",
 *                "due_date"?, "is_daily"? }
 *
 * Returns the created task with what it currently pays, so the UI can show
 * the payout straight away without a second round trip. That number is not
 * stored -- it moves on its own as the deadline approaches.
 */
async function createTask(request: Request, env: Env) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Body must be JSON.' }, 400);
  }

  const parsed = parseNewTask(body);
  if (Array.isArray(parsed)) return json({ error: 'Invalid task.', problems: parsed }, 400);

  const row = await env.DB.prepare(
    `INSERT INTO task (title, category, due_date, is_daily, priority, size)
          VALUES (?, ?, ?, ?, ?, ?)
       RETURNING ${TASK_COLUMNS}`
  )
    .bind(parsed.title, parsed.category, parsed.due_date,
          parsed.is_daily, parsed.priority, parsed.size)
    .first<TaskRow>();

  if (!row) return json({ error: 'Insert reported no row.' }, 500);

  const today = todayISO();
  return json(
    { ...row, is_daily: Boolean(row.is_daily), points: pointsFor(row, today), claimable: true },
    201
  );
}

/**
 * PATCH /tasks/:id  -- change only the fields you send.
 *
 * The payout is not stored, so editing priority, size or the deadline moves it
 * on its own; the response carries the new figure.
 */
async function patchTask(id: number, request: Request, env: Env) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Body must be JSON.' }, 400);
  }

  const existing = await env.DB.prepare(`SELECT ${TASK_COLUMNS} FROM task WHERE id = ?`)
    .bind(id).first<TaskRow>();
  if (!existing) return json({ error: `No task with id ${id}.` }, 404);

  const parsed = parsePatch(body, existing);
  if (Array.isArray(parsed)) return json({ error: 'Invalid edit.', problems: parsed }, 400);

  const keys = Object.keys(parsed.changes) as (keyof TaskFields)[];
  const row = await env.DB.prepare(
    `UPDATE task SET ${keys.map((k) => `${k} = ?`).join(', ')}
      WHERE id = ?
  RETURNING ${TASK_COLUMNS}`
  )
    .bind(...keys.map((k) => parsed.changes[k] ?? null), id)
    .first<TaskRow>();

  if (!row) return json({ error: 'Update reported no row.' }, 500);

  // last_done is deliberately left alone. Clearing it when a task stops being
  // daily would mean flipping is_daily off and on again handed you a second
  // claim on a day you had already banked it.
  const today = todayISO();
  return json({
    ...row,
    is_daily: Boolean(row.is_daily),
    points: pointsFor(row, today),
    claimable: isClaimable(row, today),
    changed: keys,
  });
}

/**
 * DELETE /tasks/:id -- drop a task without paying for it.
 *
 * Deliberately writes nothing to the ledger. Completing a task pays; deleting
 * one is giving up on it, and the two must not be the same operation.
 */
async function deleteTask(id: number, env: Env) {
  const row = await env.DB.prepare(`DELETE FROM task WHERE id = ? RETURNING id, title`)
    .bind(id).first<{ id: number; title: string }>();

  if (!row) return json({ error: `No task with id ${id}.` }, 404);

  return json({ deleted: row, points_awarded: 0 });
}

/**
 * POST /tasks/complete  { "ids": [1, 5] }
 *
 * Points are recomputed here from the stored row. The browser sends ids and
 * nothing else -- if it sent the point value, you could award yourself
 * anything from the dev console.
 *
 * Every write goes in one batch(): either all the ledger rows are written and
 * all the tasks are cleared, or nothing happens. Without that, a failure
 * halfway through could delete a task you were never paid for.
 */
async function completeTasks(request: Request, env: Env) {
  let body: { ids?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Body must be JSON.' }, 400);
  }

  const ids = Array.isArray(body.ids)
    ? body.ids.filter((n): n is number => Number.isInteger(n))
    : [];
  if (ids.length === 0) {
    return json({ error: 'Send { "ids": [...] } with at least one task id.' }, 400);
  }

  const today = todayISO();
  const holes = ids.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT ${TASK_COLUMNS} FROM task WHERE id IN (${holes})`
  ).bind(...ids).all<TaskRow>();

  if (results.length === 0) return json({ error: 'No such tasks.' }, 404);

  const claimable = results.filter((t) => isClaimable(t, today));
  const skipped = results
    .filter((t) => !isClaimable(t, today))
    .map((t) => ({ id: t.id, title: t.title, reason: 'already done today' }));

  if (claimable.length === 0) {
    return json({ error: 'Nothing claimable.', skipped }, 409);
  }

  const statements: D1PreparedStatement[] = [];
  let earned = 0;

  for (const task of claimable) {
    const points = pointsFor(task, today);
    earned += points;

    statements.push(
      env.DB.prepare(
        `INSERT INTO ledger (delta, kind, label) VALUES (?, 'earn', ?)`
      ).bind(points, task.title)
    );

    // A daily task resets for tomorrow; a one-off is gone for good -- the
    // ledger row above keeps the receipt, which is why it copies the title.
    statements.push(
      task.is_daily
        ? env.DB.prepare(`UPDATE task SET last_done = ? WHERE id = ?`).bind(today, task.id)
        : env.DB.prepare(`DELETE FROM task WHERE id = ?`).bind(task.id)
    );
  }

  await env.DB.batch(statements);

  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(delta), 0) AS balance FROM ledger`
  ).first<{ balance: number }>();

  return json({
    completed: claimable.map((t) => ({
      id: t.id,
      title: t.title,
      points: pointsFor(t, today),
      reset: Boolean(t.is_daily),
    })),
    skipped,
    earned,
    balance: row?.balance ?? 0,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    if (method === 'GET'  && pathname === '/tasks') return listTasks(env);
    if (method === 'POST' && pathname === '/tasks') return createTask(request, env);

    // Only digits, so this can never shadow /tasks/complete.
    const byId = pathname.match(/^\/tasks\/(\d+)$/);
    if (byId) {
      const id = Number(byId[1]);
      if (method === 'PATCH')  return patchTask(id, request, env);
      if (method === 'DELETE') return deleteTask(id, env);
      return json({ error: `${method} not allowed on ${pathname}.`, allow: ['PATCH', 'DELETE'] }, 405);
    }
    if (method === 'GET' && pathname === '/balance') return getBalance(env);

    if (method === 'GET'  && pathname === '/rewards')        return listRewards(env);
    if (method === 'POST' && pathname === '/rewards/redeem') return redeemRewards(request, env);
    if (method === 'GET'  && pathname === '/ledger')         return listLedger(url, env);

    const refund = pathname.match(/^\/ledger\/(\d+)\/refund$/);
    if (refund) {
      if (method === 'POST') return refundPurchase(Number(refund[1]), env);
      return json({ error: `${method} not allowed on ${pathname}.`, allow: ['POST'] }, 405);
    }
    if (method === 'POST' && pathname === '/tasks/complete')
      return completeTasks(request, env);

    return json(
      {
        error: 'Not found.',
        routes: [
          'GET    /tasks',
          'POST   /tasks',
          'PATCH  /tasks/:id',
          'DELETE /tasks/:id',
          'GET    /balance',
          'POST   /tasks/complete',
          'GET    /rewards',
          'POST   /rewards/redeem',
          'GET    /ledger?limit=6',
          'POST   /ledger/:id/refund',
        ],
      },
      404
    );
  },
};
