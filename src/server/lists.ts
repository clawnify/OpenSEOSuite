// Keyword lists: named sets of keywords in one market, each keyword with its
// numbers as DataForSEO last gave them. There is no cap on how many lists or
// keywords: the database holds them. Keywords travel to the database as one
// JSON value read with json_each, so a thousand of them are one statement,
// well inside its 100 values per statement and 1,000 statements per request.

import type { ConnectionsEnv } from "@clawnify/connections";
import { lookupCost } from "../shared/price.js";
import { DfsError, live } from "./dfs.js";
import { keywordRow, type KeywordRow } from "./parse.js";
import { get, newId, nowIso, parseJson, query, run } from "./store.js";

/** Keywords one keyword_overview request takes (DataForSEO's limit). */
const LOOKUP_CHUNK = 700;
/** Keywords one call to the app looks up, to stay inside one request's time and subrequest budget. Larger lists go in turns. */
export const LOOKUP_PER_CALL = 7000;
/** Keywords per write statement: one JSON value each. */
const WRITE_CHUNK = 1000;
/** DataForSEO refuses a keyword longer than this, or with more words. */
const MAX_CHARS = 80;
const MAX_WORDS = 10;

export interface KeywordList {
  id: string;
  name: string;
  location_code: number;
  language_code: string;
  created_at: string;
  updated_at: string;
}

export interface ListSummary extends KeywordList {
  keywords: number;
  volume: number | null;
}

/** One keyword of a list as the app shows it: the keyword row the reports use, plus when its numbers were read. */
export interface ListKeyword extends KeywordRow {
  checked_at: string | null;
  added_at: string;
}

interface Stored {
  keyword: string;
  volume: number | null;
  kd: number | null;
  cpc: number | null;
  trend: number | null;
  intent: string | null;
  data: { intents: string[]; cluster: string; months: (number | null)[]; competition: string | null; ref_domains: number | null };
  checked_at: string | null;
}

type DbRow = Omit<Stored, "data"> & { data: string; added_at: string };

const stored = (r: KeywordRow, checkedAt: string | null): Stored => ({
  keyword: r.keyword.toLowerCase(),
  volume: r.volume,
  kd: r.kd,
  cpc: r.cpc,
  trend: r.trend,
  intent: r.intent,
  data: { intents: r.intents, cluster: r.cluster, months: r.months, competition: r.competition, ref_domains: r.ref_domains },
  checked_at: checkedAt,
});

/** A keyword nothing is known about yet. */
const blank = (keyword: string): Stored => ({
  keyword, volume: null, kd: null, cpc: null, trend: null, intent: null,
  data: { intents: [], cluster: keyword, months: [], competition: null, ref_domains: null }, checked_at: null,
});

export function shown(r: DbRow): ListKeyword {
  const d = parseJson<Partial<Stored["data"]>>(r.data, {});
  return {
    keyword: r.keyword, volume: r.volume, kd: r.kd, cpc: r.cpc, trend: r.trend, intent: r.intent,
    competition: d.competition ?? null, intents: d.intents ?? [], cluster: d.cluster ?? r.keyword, months: d.months ?? [],
    ref_domains: d.ref_domains ?? null, words: r.keyword.split(" ").length, checked_at: r.checked_at, added_at: r.added_at,
  };
}

/** Why DataForSEO would refuse a keyword, or null when it takes it. */
export function refusal(k: string): string | null {
  if (k.length > MAX_CHARS) return `longer than ${MAX_CHARS} characters`;
  if (k.split(" ").length > MAX_WORDS) return `more than ${MAX_WORDS} words`;
  return null;
}

const chunks = <T>(xs: T[], size: number) => Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size));

/**
 * Writes keywords into a list. `keep` leaves a keyword already there as it is;
 * `replace` overwrites its numbers. Returns how many rows were written.
 */
async function write(listId: string, rows: Stored[], mode: "keep" | "replace"): Promise<number> {
  const onConflict =
    mode === "keep"
      ? "DO NOTHING"
      : "DO UPDATE SET volume = excluded.volume, kd = excluded.kd, cpc = excluded.cpc, trend = excluded.trend, intent = excluded.intent, data = excluded.data, checked_at = excluded.checked_at";
  let n = 0;
  for (const part of chunks(rows, WRITE_CHUNK)) {
    // WHERE true: SQLite needs it to read ON CONFLICT after a SELECT as the upsert clause.
    const r = await run(
      `INSERT INTO list_keywords (list_id, keyword, volume, kd, cpc, trend, intent, data, checked_at)
       SELECT ?, json_extract(value, '$.keyword'), json_extract(value, '$.volume'), json_extract(value, '$.kd'), json_extract(value, '$.cpc'),
              json_extract(value, '$.trend'), json_extract(value, '$.intent'), json_extract(value, '$.data'), json_extract(value, '$.checked_at')
       FROM json_each(?) WHERE true
       ON CONFLICT (list_id, keyword) ${onConflict}`,
      [listId, JSON.stringify(part)],
    );
    n += r.changes;
  }
  if (n) await touch(listId);
  return n;
}

const touch = (listId: string) => run("UPDATE keyword_lists SET updated_at = ? WHERE id = ?", [nowIso(), listId]);

/** Which of these keywords the list already holds. */
async function present(listId: string, keywords: string[]): Promise<Set<string>> {
  const have = new Set<string>();
  for (const part of chunks(keywords, WRITE_CHUNK)) {
    const rows = await query<{ keyword: string }>("SELECT keyword FROM list_keywords WHERE list_id = ? AND keyword IN (SELECT value FROM json_each(?))", [listId, JSON.stringify(part)]);
    for (const r of rows) have.add(r.keyword);
  }
  return have;
}

/**
 * Looks keywords up on DataForSEO, 700 a request. A keyword DataForSEO has no
 * data for is left out of its answer, and not charged. Stops at the first
 * failure and says why, keeping what arrived before it.
 */
async function lookUp(env: ConnectionsEnv, keywords: string[], m: { location_code: number; language_code: string }) {
  const found = new Map<string, KeywordRow>();
  const asked: string[] = [];
  let cost = 0;
  let error: DfsError | Error | null = null;
  for (const part of chunks(keywords, LOOKUP_CHUNK)) {
    try {
      const r = await live<{ items?: unknown[] }>(env, "keyword-list", "/v3/dataforseo_labs/google/keyword_overview/live", { keywords: part, ...m });
      cost += r.cost;
      asked.push(...part);
      for (const it of r.result?.items ?? []) {
        const k = keywordRow(it);
        if (k) found.set(k.keyword.toLowerCase(), k);
      }
    } catch (err) {
      error = err instanceof Error ? err : new Error(String(err));
      break;
    }
  }
  return { found, asked, cost, error };
}

// ── Lists ──────────────────────────────────────────────────────────

export const getList = async (id: string) => (await get<KeywordList>("SELECT * FROM keyword_lists WHERE id = ?", [id])) ?? null;

export async function listLists(opts: { location_code?: number; language_code?: string; offset: number; limit: number }) {
  const where: string[] = [];
  const vals: unknown[] = [];
  if (opts.location_code !== undefined && opts.language_code) {
    where.push("l.location_code = ? AND l.language_code = ?");
    vals.push(opts.location_code, opts.language_code);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const items = await query<ListSummary>(
    `SELECT l.*, COUNT(k.keyword) AS keywords, SUM(k.volume) AS volume
     FROM keyword_lists l LEFT JOIN list_keywords k ON k.list_id = l.id ${w}
     GROUP BY l.id ORDER BY l.updated_at DESC LIMIT ? OFFSET ?`,
    [...vals, opts.limit, opts.offset],
  );
  const n = await get<{ n: number }>(`SELECT COUNT(*) AS n FROM keyword_lists l ${w}`, vals);
  return { items, total: n?.n ?? 0 };
}

export async function createList(name: string, m: { location_code: number; language_code: string }): Promise<KeywordList> {
  const id = newId();
  await run("INSERT INTO keyword_lists (id, name, location_code, language_code) VALUES (?, ?, ?, ?)", [id, name, m.location_code, m.language_code]);
  return (await getList(id))!;
}

export async function renameList(id: string, name: string) {
  await run("UPDATE keyword_lists SET name = ?, updated_at = ? WHERE id = ?", [name, nowIso(), id]);
}

export async function deleteList(id: string) {
  await run("DELETE FROM list_keywords WHERE list_id = ?", [id]);
  await run("DELETE FROM keyword_lists WHERE id = ?", [id]);
}

/** Totals over every keyword in the list, for the figures above its table. */
export async function listTotals(id: string) {
  const t = await get<{ keywords: number; volume: number | null; kd: number | null; unchecked: number; oldest: string | null; newest: string | null }>(
    `SELECT COUNT(*) AS keywords, SUM(volume) AS volume, ROUND(AVG(kd)) AS kd,
            SUM(CASE WHEN checked_at IS NULL THEN 1 ELSE 0 END) AS unchecked, MIN(checked_at) AS oldest, MAX(checked_at) AS newest
     FROM list_keywords WHERE list_id = ?`,
    [id],
  );
  return { keywords: t?.keywords ?? 0, volume: t?.volume ?? null, kd: t?.kd ?? null, unchecked: t?.unchecked ?? 0, oldest: t?.oldest ?? null, newest: t?.newest ?? null };
}

const SORTS = new Set(["keyword", "volume", "kd", "cpc", "trend", "added_at", "checked_at"]);

export async function listKeywords(id: string, v: { offset: number; limit: number; search?: string; intent?: string; sort?: string; dir?: "asc" | "desc" }) {
  const where = ["list_id = ?"];
  const vals: unknown[] = [id];
  if (v.search) {
    where.push("keyword LIKE ? ESCAPE '\\'");
    vals.push(`%${v.search.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  if (v.intent) {
    where.push("intent = ?");
    vals.push(v.intent);
  }
  const sort = SORTS.has(v.sort ?? "") ? v.sort! : "volume";
  const dir = v.dir === "asc" ? "ASC" : "DESC";
  const w = where.join(" AND ");
  const rows = await query<DbRow>(`SELECT * FROM list_keywords WHERE ${w} ORDER BY ${sort} IS NULL, ${sort} ${dir}, keyword LIMIT ? OFFSET ?`, [...vals, v.limit, v.offset]);
  const n = await get<{ n: number }>(`SELECT COUNT(*) AS n FROM list_keywords WHERE ${w}`, vals);
  return { rows: rows.map(shown), total: n?.n ?? 0 };
}

/** Every keyword of a list, for the CSV: volume first. */
export async function allKeywords(id: string): Promise<ListKeyword[]> {
  return (await query<DbRow>("SELECT * FROM list_keywords WHERE list_id = ? ORDER BY volume IS NULL, volume DESC, keyword", [id])).map(shown);
}

// ── Adding, removing, refreshing ───────────────────────────────────

/** Adds keyword rows a saved report already has, with the report's numbers. Free. */
export async function addFromRows(listId: string, rows: KeywordRow[], fetchedAt: string) {
  const unique = [...new Map(rows.map((r) => [r.keyword.toLowerCase(), r])).values()];
  const added = await write(listId, unique.map((r) => stored(r, fetchedAt)), "keep");
  return { added, skipped: unique.length - added };
}

/** What adding these typed keywords would look up and cost: the ones the list lacks and DataForSEO takes. */
export async function plan(listId: string, keywords: string[]) {
  const have = await present(listId, keywords);
  const fresh: string[] = [];
  const refused: { keyword: string; reason: string }[] = [];
  for (const k of keywords) {
    if (have.has(k)) continue;
    const why = refusal(k);
    if (why) refused.push({ keyword: k, reason: why });
    else fresh.push(k);
  }
  return { fresh: fresh.slice(0, LOOKUP_PER_CALL), over: Math.max(0, fresh.length - LOOKUP_PER_CALL), present: have.size, refused, cost: lookupCost(Math.min(fresh.length, LOOKUP_PER_CALL)) };
}

/**
 * Adds typed keywords: looks the new ones up, then saves them. Keywords whose
 * lookup failed are saved without numbers, for a refresh to fill in.
 */
export async function addTyped(env: ConnectionsEnv, list: KeywordList, fresh: string[]) {
  const m = { location_code: list.location_code, language_code: list.language_code };
  const { found, asked, cost, error } = await lookUp(env, fresh, m);
  const now = nowIso();
  const answered = new Set(asked);
  const rows = fresh.map((k) => {
    const hit = found.get(k);
    if (hit) return stored(hit, now);
    // Asked and not in the answer: DataForSEO has no data for it. Never asked: the lookup stopped first.
    return answered.has(k) ? { ...blank(k), checked_at: now } : blank(k);
  });
  const added = await write(list.id, rows, "keep");
  return { added, no_data: asked.filter((k) => !found.has(k)).length, not_looked_up: fresh.length - asked.length, cost, error: error?.message ?? null, reason: error instanceof DfsError ? error.kind : null };
}

export async function removeKeywords(listId: string, keywords: string[]) {
  let n = 0;
  for (const part of chunks(keywords, WRITE_CHUNK)) {
    n += (await run("DELETE FROM list_keywords WHERE list_id = ? AND keyword IN (SELECT value FROM json_each(?))", [listId, JSON.stringify(part)])).changes;
  }
  if (n) await touch(listId);
  return n;
}

/** Keywords a refresh started at `since` has still to read: never read, or read before it began. */
export async function staleCount(listId: string, since: string) {
  return (await get<{ n: number }>("SELECT COUNT(*) AS n FROM list_keywords WHERE list_id = ? AND (checked_at IS NULL OR checked_at < ?)", [listId, since]))?.n ?? 0;
}

/**
 * Reads the numbers again for up to LOOKUP_PER_CALL keywords not read since
 * `since`, oldest first. Call again with the same `since` until `remaining` is 0.
 */
export async function refresh(env: ConnectionsEnv, list: KeywordList, since: string) {
  const due = (
    await query<{ keyword: string }>(
      "SELECT keyword FROM list_keywords WHERE list_id = ? AND (checked_at IS NULL OR checked_at < ?) ORDER BY checked_at IS NOT NULL, checked_at LIMIT ?",
      [list.id, since, LOOKUP_PER_CALL],
    )
  ).map((r) => r.keyword);
  const { found, asked, cost, error } = await lookUp(env, due, { location_code: list.location_code, language_code: list.language_code });
  const now = nowIso();
  // A keyword DataForSEO no longer has data for keeps its old numbers, marked as read now.
  const rows = asked.filter((k) => found.has(k)).map((k) => stored(found.get(k)!, now));
  await write(list.id, rows, "replace");
  const missing = asked.filter((k) => !found.has(k));
  for (const part of chunks(missing, WRITE_CHUNK)) {
    await run("UPDATE list_keywords SET checked_at = ? WHERE list_id = ? AND keyword IN (SELECT value FROM json_each(?))", [now, list.id, JSON.stringify(part)]);
  }
  if (asked.length) await touch(list.id);
  return { refreshed: rows.length, no_data: missing.length, remaining: await staleCount(list.id, since), cost, error: error?.message ?? null, reason: error instanceof DfsError ? error.kind : null };
}

// ── CSV ────────────────────────────────────────────────────────────

/** A text cell, quoted, and kept from being read as a formula by a spreadsheet. */
const cell = (v: string | null) => {
  if (v === null) return "";
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const numCell = (v: number | null) => (v === null ? "" : String(v));

export function toCsv(rows: ListKeyword[]): string {
  const head = "keyword,volume,kd,cpc,intent,yoy_percent,cluster,checked_at";
  const lines = rows.map((r) => [cell(r.keyword), numCell(r.volume), numCell(r.kd), numCell(r.cpc), cell(r.intent), numCell(r.trend), cell(r.cluster), cell(r.checked_at)].join(","));
  return [head, ...lines].join("\r\n") + "\r\n";
}
