/**
 * The points formula, ported from task.py:
 *
 *     pv = (size * 30) + ((priority ** 2) * num_days.days)
 *
 * where num_days is (due_date - today), so a positive number means early.
 * Finishing early pays; finishing late erodes the payout, down to LATE_FLOOR.
 *
 * Three things here are NOT from your original, and are marked ADDED. Each is
 * a single constant, so you can neutralise any of them if you disagree.
 */

export interface TaskRow {
  id: number;
  title: string;
  category: string;
  due_date: string | null;
  is_daily: number;
  last_done: string | null;
  priority: number; // 1 (super low) .. 5 (super high)
  size: number;     // 1 (email, 10-30 min) .. 10 (final, 15+ hrs)
}

export const SIZE_WEIGHT = 30;

/**
 * ADDED. Your formula grows the early-bird bonus without limit, so a task
 * created with a due date a year out and completed immediately would pay
 * 365 * priority^2 -- up to 9125 points for one chore. Capping the *early*
 * side at two weeks keeps the incentive (finish early) without the exploit.
 * Set to Infinity to get the original behaviour back.
 */
export const EARLY_CAP_DAYS = 14;

/**
 * ADDED. "daily tasks give less points" from TASCII components.txt, which
 * doesn't say how much less. Half felt right; it's one number to change.
 */
export const DAILY_FACTOR = 0.5;

/**
 * ADDED. Uncapped, the late penalty crosses zero at (size * 30) / priority^2
 * days -- about 8 days for a big assignment -- and keeps falling, so a task
 * left for a month would cost hundreds of points to finish. That makes
 * deleting an old task strictly better than doing it, which is backwards for
 * a to-do app.
 *
 * With the floor, being late still costs you the entire early-bird bonus and
 * can erode the base all the way down, but finishing is never worse than
 * walking away. Set to -Infinity for the original unbounded behaviour.
 */
export const LATE_FLOOR = 0;

/** Whole days between two ISO dates. Positive when `due` is after `today`. */
export function daysEarly(due: string | null, today: string): number {
  if (!due) return 0;
  const ms = Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function pointsFor(task: TaskRow, today: string): number {
  const base = task.size * SIZE_WEIGHT;

  // A daily task has no deadline, so there's no early-bird term to apply.
  if (task.is_daily) return Math.round(base * DAILY_FACTOR);

  const raw = daysEarly(task.due_date, today);
  // Cap how far ahead the bonus keeps growing.
  const days = raw > EARLY_CAP_DAYS ? EARLY_CAP_DAYS : raw;

  const points = base + task.priority ** 2 * days;

  // Only ever bites when late: days >= 0 gives at least `base`, which is > 0.
  return points < LATE_FLOOR ? LATE_FLOOR : points;
}

/** A daily task already claimed today can't be claimed again. */
export function isClaimable(task: TaskRow, today: string): boolean {
  return !task.is_daily || task.last_done !== today;
}

/** Server's own date, in the app's ISO form. Never trust the browser for this. */
export function todayISO(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
