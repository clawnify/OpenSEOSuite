// The app's background work moves one step per queue delivery: collect
// finished rank checks and crawls, post the rank checks that are due, refresh
// one project's numbers. No single request does long work, and the next step
// is booked for when something is next due (a minute away while checks or a
// crawl are in flight).

import type { ConnectionsEnv } from "@clawnify/connections";
import type { QueueEnv } from "@clawnify/queue";
import { crawling, pollAudits } from "./audits.js";
import { DfsError } from "./dfs.js";
import { collect, inFlight, nextDue, postDue } from "./ranks.js";
import { fetchReport, normalise } from "./reports.js";
import { getSettings, listProjects, query, run, type Settings } from "./store.js";

export type StepEnv = ConnectionsEnv & QueueEnv;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const WEEK = 7 * DAY;
/** After DataForSEO says the balance is too low or the connection is missing, wait this long before asking again. */
const BLOCKED_RETRY = 6 * 60 * MINUTE;

/** Each project's numbers are read weekly or daily: when its last overview is that old. */
export async function nextSnapshot(s: Settings, now: Date): Promise<{ due: Date | null; domain: string | null }> {
  if (s.snapshot_cadence === "off") return { due: null, domain: null };
  const projects = await listProjects();
  if (!projects.length) return { due: null, domain: null };
  const last = await query<{ subject: string; at: string }>(
    "SELECT subject, MAX(fetched_at) AS at FROM reports WHERE kind = 'overview' AND location_code = ? AND language_code = ? GROUP BY subject",
    [s.location_code, s.language_code],
  );
  const at = new Map(last.map((r) => [r.subject, Date.parse(r.at)]));
  const every = s.snapshot_cadence === "daily" ? DAY : WEEK;
  let best: { due: Date; domain: string } | null = null;
  for (const p of projects) {
    const due = new Date(at.has(p.domain) ? at.get(p.domain)! + every : now.getTime());
    if (!best || due < best.due) best = { due, domain: p.domain };
  }
  return best ?? { due: null, domain: null };
}

/** When the next step should run: a minute away while work is in flight, else when something next falls due. */
export async function nextStep(s: Settings, now: Date): Promise<Date | null> {
  if ((await inFlight()) || (await crawling())) return new Date(now.getTime() + MINUTE);
  let snap = (await nextSnapshot(s, now)).due;
  if (snap && s.snapshot_failed_at) snap = new Date(Math.max(snap.getTime(), Date.parse(s.snapshot_failed_at) + BLOCKED_RETRY));
  const dates = [await nextDue(s, now), snap].filter((d): d is Date => d !== null);
  if (!dates.length) return null;
  return new Date(Math.max(now.getTime(), Math.min(...dates.map((d) => d.getTime()))));
}

const blocked = (err: unknown) => err instanceof DfsError && (err.kind === "funds" || err.kind === "not_connected" || err.kind === "access");
const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

/** One step of background work. Returns when to step again. */
export async function step(env: ConnectionsEnv, now = new Date()): Promise<Date | null> {
  const s = await getSettings();
  let error: string | null = null;
  try {
    await pollAudits(env, now);
    await collect(env, s, now);
    await postDue(env, s, now);
  } catch (err) {
    error = message(err);
    if (blocked(err)) {
      await run("UPDATE settings SET last_error = ? WHERE id = 1", [error]);
      return new Date(now.getTime() + BLOCKED_RETRY);
    }
  }
  // A refresh that failed waits hours before it is tried again: a refresh can be half charged before it fails.
  const snap = await nextSnapshot(s, now);
  const resting = s.snapshot_failed_at && now.getTime() - Date.parse(s.snapshot_failed_at) < BLOCKED_RETRY;
  if (snap.domain && snap.due && snap.due.getTime() <= now.getTime() && !resting) {
    try {
      const r = normalise("overview", snap.domain, s, {});
      if (!("error" in r)) await fetchReport(env, r, s);
      if (s.snapshot_failed_at) await run("UPDATE settings SET snapshot_failed_at = NULL WHERE id = 1");
    } catch (err) {
      error ??= `Refreshing ${snap.domain}: ${message(err)}`;
      await run("UPDATE settings SET snapshot_failed_at = ? WHERE id = 1", [now.toISOString()]);
    }
  }
  if (error !== s.last_error) await run("UPDATE settings SET last_error = ? WHERE id = 1", [error]);
  return nextStep(await getSettings(), now);
}

// ── Booking the next step on the platform queue ────────────────────

/** The earliest bookable minute: never the current one. */
export function bookableAt(runAt: Date, now = new Date()): Date {
  const next = Math.floor(now.getTime() / MINUTE) * MINUTE + MINUTE;
  return runAt.getTime() < next ? new Date(next) : runAt;
}

/** Books the next step, replacing whatever was booked. */
export async function book(env: QueueEnv, origin: string, when: Date | null, now = new Date()): Promise<void> {
  const s = await getSettings();
  const { enqueueJob, cancelJob } = await import("@clawnify/queue");
  if (!when) {
    if (s.job_id) await cancelJob(env, s.job_id).catch(() => undefined);
    await run("UPDATE settings SET job_id = NULL, next_step_at = NULL WHERE id = 1");
    return;
  }
  const runAt = bookableAt(when, now);
  if (s.next_step_at && Date.parse(s.next_step_at) === runAt.getTime() && s.job_id) return;
  try {
    if (s.job_id) await cancelJob(env, s.job_id).catch(() => undefined);
    const job = await enqueueJob(env, {
      targetUrl: `${origin}/api/run`,
      payload: {},
      runAt,
      idempotencyKey: `seo-suite-${new URL(origin).host}-${runAt.toISOString().slice(0, 16)}`,
      maxAttempts: 3,
    });
    await run("UPDATE settings SET job_id = ?, next_step_at = ? WHERE id = 1", [job.id, runAt.toISOString()]);
  } catch {
    // No queue here (local development): the next page load books it again.
  }
}

/** One step, then the next one booked. */
export async function stepAndBook(env: StepEnv, origin: string): Promise<Date | null> {
  const next = await step(env);
  await book(env, origin, next);
  return next;
}

/** Books a step when work is due and nothing is booked, or the booking is long overdue. */
export async function ensureBooked(env: StepEnv, origin: string, now = new Date()): Promise<void> {
  const s = await getSettings();
  const overdue = !s.next_step_at || Date.parse(s.next_step_at) < now.getTime() - 5 * MINUTE;
  if (!overdue) return;
  const when = await nextStep(s, now);
  if (when) await book(env, origin, when, now);
}

/** Books a step right away: after someone adds keywords, starts an audit or asks for a check. */
export async function stepSoon(env: StepEnv, origin: string): Promise<void> {
  await book(env, origin, new Date());
}
