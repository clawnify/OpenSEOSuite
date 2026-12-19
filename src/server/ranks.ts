// Rank tracking: each tracked keyword is checked on Google on a schedule
// through DataForSEO's standard queue (the cheapest way to ask), and every
// finished check is kept, so a keyword's position history is never lost.
// Checks are posted on one step and collected on later ones.

import type { ConnectionsEnv } from "@clawnify/connections";
import { DfsError, fetchTask, IN_PROGRESS, live, NO_RESULTS, post, PRICE } from "./dfs.js";
import { keywordRow, parseSerp, positionOf } from "./parse.js";
import { get, newId, nowIso, query, run, type Settings, type TrackedRow } from "./store.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** DataForSEO's standard queue usually answers within minutes; past two hours a check is given up on. */
const CHECK_TIMEOUT = 2 * HOUR;
/** Per step, to stay well inside one request's time and subrequest budget. */
const POST_PER_STEP = 300;
const FETCH_PER_STEP = 40;
/** Keywords one metrics lookup takes (DataForSEO's limit is 700). */
const LOOKUP_CHUNK = 700;
/** At most this many keywords per project. */
export const MAX_TRACKED = 2000;

export const periodOf = (s: Settings) => (s.rank_cadence === "weekly" ? 7 * DAY : DAY);

/** What tracking these keywords costs a month at the current cadence and depth, in US dollars. */
export function monthlyCost(keywords: number, s: Settings): number {
  if (s.rank_cadence === "off") return 0;
  const checks = s.rank_cadence === "weekly" ? 30 / 7 : 30;
  return keywords * checks * PRICE.serpQueued(s.rank_depth);
}

/** Keywords as people paste them: one per line or comma-separated, trimmed, lowercased, unique. */
export function keywordList(input: unknown, max = MAX_TRACKED): string[] {
  const parts = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\n,]+/) : [];
  const out: string[] = [];
  for (const p of parts) {
    if (typeof p !== "string") continue;
    const k = p.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200);
    if (k && !out.includes(k)) out.push(k);
    if (out.length >= max) break;
  }
  return out;
}

/** Adds keywords to a project and looks up their volume, difficulty and intent once. Returns how many were new. */
export async function addKeywords(env: ConnectionsEnv, projectId: string, keywords: string[], m: { location_code: number; language_code: string }) {
  const existing = new Set(
    (await query<{ keyword: string }>("SELECT keyword FROM tracked_keywords WHERE project_id = ? AND location_code = ? AND language_code = ?", [projectId, m.location_code, m.language_code])).map((r) => r.keyword),
  );
  const count = await get<{ n: number }>("SELECT COUNT(*) AS n FROM tracked_keywords WHERE project_id = ?", [projectId]);
  const room = MAX_TRACKED - (count?.n ?? 0);
  const fresh = keywords.filter((k) => !existing.has(k)).slice(0, Math.max(0, room));
  for (const k of fresh) {
    await run("INSERT INTO tracked_keywords (id, project_id, keyword, location_code, language_code) VALUES (?, ?, ?, ?, ?)", [newId(), projectId, k, m.location_code, m.language_code]);
  }
  let cost = 0;
  let lookupError: string | null = null;
  for (let i = 0; i < fresh.length; i += LOOKUP_CHUNK) {
    const chunk = fresh.slice(i, i + LOOKUP_CHUNK);
    try {
      const r = await live<{ items?: unknown[] }>(env, "track", "/v3/dataforseo_labs/google/keyword_overview/live", { keywords: chunk, ...m });
      cost += r.cost;
      for (const it of r.result?.items ?? []) {
        const k = keywordRow(it);
        if (!k) continue;
        await run(
          "UPDATE tracked_keywords SET volume = ?, kd = ?, cpc = ?, intent = ? WHERE project_id = ? AND keyword = ? AND location_code = ? AND language_code = ?",
          [k.volume, k.kd, k.cpc, k.intent, projectId, k.keyword.toLowerCase(), m.location_code, m.language_code],
        );
      }
    } catch (err) {
      // The keywords are tracked either way; volumes are a nicety the first check does not need.
      lookupError = err instanceof Error ? err.message : String(err);
      if (err instanceof DfsError && (err.kind === "funds" || err.kind === "not_connected")) break;
    }
  }
  return { added: fresh.length, skipped: keywords.length - fresh.length, cost, lookup_error: lookupError };
}

/** Makes every keyword of a project due now, so the next step checks them all. */
export async function checkNow(projectId: string): Promise<number> {
  await run("UPDATE tracked_keywords SET posted_at = NULL WHERE project_id = ? AND task_id IS NULL", [projectId]);
  const n = await get<{ n: number }>("SELECT COUNT(*) AS n FROM tracked_keywords WHERE project_id = ? AND task_id IS NULL", [projectId]);
  return n?.n ?? 0;
}

/** Keywords whose next check is due: never checked, or last posted a full period ago (an hour's slack). */
async function dueKeywords(s: Settings, now: Date, limit: number): Promise<TrackedRow[]> {
  if (s.rank_cadence === "off") return query<TrackedRow>("SELECT * FROM tracked_keywords WHERE task_id IS NULL AND posted_at IS NULL ORDER BY created_at LIMIT ?", [limit]);
  const before = new Date(now.getTime() - periodOf(s) + HOUR).toISOString();
  return query<TrackedRow>(
    "SELECT * FROM tracked_keywords WHERE task_id IS NULL AND (posted_at IS NULL OR posted_at <= ?) ORDER BY posted_at IS NOT NULL, posted_at LIMIT ?",
    [before, limit],
  );
}

/** When the next keyword falls due, or null when none will. */
export async function nextDue(s: Settings, now: Date): Promise<Date | null> {
  const never = await get<{ n: number }>("SELECT COUNT(*) AS n FROM tracked_keywords WHERE task_id IS NULL AND posted_at IS NULL");
  if (never?.n) return now;
  if (s.rank_cadence === "off") return null;
  const oldest = await get<{ at: string | null }>("SELECT MIN(posted_at) AS at FROM tracked_keywords WHERE task_id IS NULL");
  return oldest?.at ? new Date(Date.parse(oldest.at) + periodOf(s) - HOUR) : null;
}

export async function inFlight(): Promise<number> {
  return (await get<{ n: number }>("SELECT COUNT(*) AS n FROM tracked_keywords WHERE task_id IS NOT NULL"))?.n ?? 0;
}

/** Posts the checks that are due, up to 100 per request. */
export async function postDue(env: ConnectionsEnv, s: Settings, now: Date): Promise<number> {
  const due = await dueKeywords(s, now, POST_PER_STEP);
  let posted = 0;
  for (let i = 0; i < due.length; i += 100) {
    const chunk = due.slice(i, i + 100);
    const tasks = await post(env, "rank-check", "/v3/serp/google/organic/task_post", chunk.map((k) => ({
      keyword: k.keyword, location_code: k.location_code, language_code: k.language_code, depth: s.rank_depth, tag: k.id,
    })));
    const at = nowIso();
    for (const [j, t] of tasks.entries()) {
      // The tag is the keyword's id; the order of the answer is the fallback.
      const id = typeof t.data?.tag === "string" ? t.data.tag : chunk[j]?.id;
      if (!id) continue;
      if (t.status_code === 20100 && t.id) {
        await run("UPDATE tracked_keywords SET task_id = ?, posted_at = ?, error = NULL WHERE id = ?", [t.id, at, id]);
        posted += 1;
      } else {
        await run("UPDATE tracked_keywords SET posted_at = ?, error = ? WHERE id = ?", [at, `DataForSEO did not take this check: ${t.status_message ?? "no reason given"}`, id]);
      }
    }
  }
  return posted;
}

async function finish(k: TrackedRow & { domain: string }, depth: number, result: unknown): Promise<void> {
  const serp = parseSerp(result ?? {});
  const { position, url } = positionOf(serp, k.domain);
  const at = nowIso();
  await run("INSERT INTO rank_checks (id, keyword_id, position, url, depth, top, features, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
    newId(), k.id, position, url, depth, JSON.stringify(serp.rows.slice(0, 10)), JSON.stringify(serp.features), at,
  ]);
  const best = position === null ? k.best_position : k.best_position === null ? position : Math.min(k.best_position, position);
  await run(
    "UPDATE tracked_keywords SET task_id = NULL, previous_position = ?, position = ?, url = ?, best_position = ?, checked_at = ?, error = NULL WHERE id = ?",
    [k.checked_at ? k.position : null, position, url, best, at, k.id],
  );
}

async function giveUp(id: string, error: string): Promise<void> {
  await run("UPDATE tracked_keywords SET task_id = NULL, error = ? WHERE id = ?", [error.slice(0, 500), id]);
}

/** Collects finished checks: the ones DataForSEO lists as ready first, then any posted long ago. */
export async function collect(env: ConnectionsEnv, s: Settings, now: Date): Promise<number> {
  const flying = await inFlight();
  if (!flying) return 0;
  let ready = new Set<string>();
  try {
    const t = await fetchTask<{ id?: string }>(env, "/v3/serp/google/organic/tasks_ready");
    ready = new Set((t.result ?? []).map((r) => r.id).filter((x): x is string => !!x));
  } catch {
    // Without the ready list, fall back to asking for the oldest checks one by one.
  }
  type Row = TrackedRow & { domain: string };
  const candidates = await query<Row>(
    "SELECT k.*, p.domain FROM tracked_keywords k JOIN projects p ON p.id = k.project_id WHERE k.task_id IS NOT NULL ORDER BY k.posted_at LIMIT 1000",
  );
  const stale = new Date(now.getTime() - 20 * MINUTE).toISOString();
  const pick = [
    ...candidates.filter((k) => ready.has(k.task_id!)),
    ...candidates.filter((k) => !ready.has(k.task_id!) && (k.posted_at ?? "") <= stale).slice(0, 10),
  ].slice(0, FETCH_PER_STEP);

  let done = 0;
  for (let i = 0; i < pick.length; i += 10) {
    await Promise.all(pick.slice(i, i + 10).map(async (k) => {
      const age = now.getTime() - Date.parse(k.posted_at ?? "");
      try {
        const t = await fetchTask(env, `/v3/serp/google/organic/task_get/advanced/${k.task_id}`);
        if (t.status_code === 20000) {
          await finish(k, s.rank_depth, t.result?.[0]);
          done += 1;
        } else if (t.status_code === NO_RESULTS) {
          await finish(k, s.rank_depth, null);
          done += 1;
        } else if (IN_PROGRESS.has(t.status_code ?? 0)) {
          if (age > CHECK_TIMEOUT) await giveUp(k.id, "DataForSEO did not finish this check within two hours");
        } else {
          await giveUp(k.id, `DataForSEO could not check this keyword: ${t.status_message ?? "no reason given"}`);
        }
      } catch (err) {
        // A network error is retried on the next step, until the check times out.
        if (age > CHECK_TIMEOUT) await giveUp(k.id, err instanceof Error ? err.message : String(err));
      }
    }));
  }
  return done;
}

export interface Buckets {
  "1-3": number;
  "4-10": number;
  "11-20": number;
  "21+": number;
  none: number;
  unchecked: number;
}

/** Tracked keywords by where they rank now. */
export async function buckets(projectId: string): Promise<Buckets & { total: number }> {
  const r = await get<Buckets & { total: number }>(
    `SELECT COUNT(*) AS total,
      SUM(CASE WHEN position BETWEEN 1 AND 3 THEN 1 ELSE 0 END) AS "1-3",
      SUM(CASE WHEN position BETWEEN 4 AND 10 THEN 1 ELSE 0 END) AS "4-10",
      SUM(CASE WHEN position BETWEEN 11 AND 20 THEN 1 ELSE 0 END) AS "11-20",
      SUM(CASE WHEN position > 20 THEN 1 ELSE 0 END) AS "21+",
      SUM(CASE WHEN position IS NULL AND checked_at IS NOT NULL THEN 1 ELSE 0 END) AS none,
      SUM(CASE WHEN checked_at IS NULL THEN 1 ELSE 0 END) AS unchecked
     FROM tracked_keywords WHERE project_id = ?`,
    [projectId],
  );
  return {
    total: r?.total ?? 0, "1-3": r?.["1-3"] ?? 0, "4-10": r?.["4-10"] ?? 0, "11-20": r?.["11-20"] ?? 0, "21+": r?.["21+"] ?? 0, none: r?.none ?? 0, unchecked: r?.unchecked ?? 0,
  };
}
