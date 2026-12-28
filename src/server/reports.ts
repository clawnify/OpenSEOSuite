// Every report the app can fetch: what it asks DataForSEO, what it costs, and
// how its answer becomes rows. A fetched report is saved; opening it again
// reads the saved copy and costs nothing. Fetching it again adds a newer copy,
// so a report's saved copies are its history.

import type { ConnectionsEnv } from "@clawnify/connections";
import { DfsError, live, PRICE } from "./dfs.js";
import {
  clusters, domainList, gapKeywords, isQuestion, keywordDetail, mergeBatch, mergeGap, parseAnchors, parseBacklinks,
  parseBacklinkSummary, parseCompetitors, parseKeywordList, parseLinkIntersect, parseRankedKeywords, parseRankHistory,
  latestSerp, parseLinkHistory, parseRankOverview, parseReferringDomains, parseSerp, parseSerpHistory, parseTopPages, siteStructure,
} from "./parse.js";
import { bareDomain, get, newId, parseJson, query, run } from "./store.js";

export const KINDS = [
  "overview", "history", "links-history", "organic-keywords", "top-pages", "competitors", "content-gap",
  "backlinks", "referring-domains", "anchors", "link-intersect",
  "keyword", "keyword-ideas", "batch",
] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (v: unknown): v is Kind => typeof v === "string" && (KINDS as readonly string[]).includes(v);

export type Source = "suggestions" | "related" | "ideas";

export interface Options {
  limit?: number;
  /** Competitor domains, for content gap and link intersect. */
  competitors?: string[];
  /** Backlinks: only the ones pointing at pages that no longer answer. */
  broken?: boolean;
  /** Keyword ideas: which list. */
  source?: Source;
}

export interface Market {
  location_code: number;
  language_code: string;
}

interface Def {
  subject: "domain" | "keyword" | "domains";
  /** Whether the answer depends on the market. Backlinks are the same everywhere. */
  market: boolean;
  limit?: { default: number; max: number };
  competitors?: boolean;
  estimate: (o: Options, subject: string) => number;
  fetch: (env: ConnectionsEnv, subject: string, m: Market, o: Options) => Promise<Fetched>;
}

interface Fetched {
  summary: unknown;
  rows: object[];
  /** How many rows DataForSEO has in all, when it says. */
  available: number | null;
  cost: number;
}

const DAY = 24 * 60 * 60 * 1000;
const MONTH = 30 * DAY;
const monthsAgo = (n: number) => new Date(Date.now() - n * MONTH).toISOString().slice(0, 8) + "01";
/** The first month DataForSEO Labs keeps a site's traffic estimate for. */
export const HISTORY_FROM = "2020-10-01";
/** The first day DataForSEO keeps a site's backlink counts for. */
export const LINKS_FROM = "2019-01-30";
/** Months from HISTORY_FROM to this one, both counted: what the history request is charged for. */
export function monthsOfHistory(now = new Date()): number {
  return (now.getUTCFullYear() - 2020) * 12 + now.getUTCMonth() + 1 - 10 + 1;
}
/** Days from LINKS_FROM to today, both counted: one row each. */
export function daysOfLinks(now = new Date()): number {
  return Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.parse(LINKS_FROM)) / DAY) + 1;
}
const total = (r: unknown) => {
  const n = (r as { total_count?: unknown } | null)?.total_count;
  return typeof n === "number" ? n : null;
};
const lim = (o: Options, d: Def) => Math.min(Math.max(1, Math.round(o.limit ?? d.limit?.default ?? 100)), d.limit?.max ?? 1000);
const BACKLINKS = { include_subdomains: true, backlinks_status_type: "live", rank_scale: "one_thousand" };

const DEFS: Record<Kind, Def> = {
  overview: {
    subject: "domain",
    market: true,
    estimate: () => PRICE.labs(1) + PRICE.backlinks(0),
    async fetch(env, target, m) {
      const [labs, links] = await Promise.allSettled([
        live(env, "overview", "/v3/dataforseo_labs/google/domain_rank_overview/live", { target, ...m }),
        live(env, "overview", "/v3/backlinks/summary/live", { target, ...BACKLINKS }),
      ]);
      if (labs.status === "rejected") throw labs.reason;
      // Backlinks need their own access on a DataForSEO account: the rest of the overview still stands without it.
      if (links.status === "rejected" && !(links.reason instanceof DfsError && links.reason.kind === "backlinks_access")) throw links.reason;
      const backlinks = links.status === "fulfilled" ? parseBacklinkSummary(links.value.result) : null;
      return {
        summary: {
          ...(parseRankOverview(labs.value.result) ?? { organic: null, paid: null }),
          backlinks,
          backlinks_note: links.status === "rejected" ? (links.reason as Error).message : null,
        },
        rows: [],
        available: null,
        cost: labs.value.cost + (links.status === "fulfilled" ? links.value.cost : 0),
      };
    },
  },
  history: {
    subject: "domain",
    market: true,
    // Every month DataForSEO has, so any period can be compared with the one before it.
    estimate: () => PRICE.labsHistory(monthsOfHistory()),
    async fetch(env, target, m) {
      const r = await live(env, "history", "/v3/dataforseo_labs/google/historical_rank_overview/live", { target, ...m, date_from: HISTORY_FROM });
      return { summary: null, rows: parseRankHistory(r.result), available: null, cost: r.cost };
    },
  },
  "links-history": {
    subject: "domain",
    market: false,
    // One row a day since DataForSEO began keeping them: the account's price list charges per request and per row.
    estimate: () => PRICE.backlinks(daysOfLinks()),
    async fetch(env, target) {
      const r = await live(env, "links-history", "/v3/backlinks/timeseries_summary/live", {
        target, date_from: LINKS_FROM, date_to: new Date().toISOString().slice(0, 10), group_range: "day", include_subdomains: true, rank_scale: "one_thousand",
      });
      return { summary: null, rows: parseLinkHistory(r.result), available: null, cost: r.cost };
    },
  },
  "organic-keywords": {
    subject: "domain",
    market: true,
    limit: { default: 100, max: 1000 },
    estimate(o) {
      return PRICE.labs(lim(o, this));
    },
    async fetch(env, target, m, o) {
      const r = await live(env, "organic-keywords", "/v3/dataforseo_labs/google/ranked_keywords/live", {
        target, ...m, limit: lim(o, DEFS["organic-keywords"]), item_types: ["organic"], order_by: ["ranked_serp_element.serp_item.etv,desc"],
      });
      return { summary: null, rows: parseRankedKeywords(r.result), available: total(r.result), cost: r.cost };
    },
  },
  "top-pages": {
    subject: "domain",
    market: true,
    limit: { default: 100, max: 1000 },
    estimate(o) {
      return PRICE.labs(lim(o, this));
    },
    async fetch(env, target, m, o) {
      const r = await live(env, "top-pages", "/v3/dataforseo_labs/google/relevant_pages/live", {
        target, ...m, limit: lim(o, DEFS["top-pages"]), order_by: ["metrics.organic.etv,desc"],
      });
      const rows = parseTopPages(r.result);
      return { summary: { structure: siteStructure(rows) }, rows, available: total(r.result), cost: r.cost };
    },
  },
  competitors: {
    subject: "domain",
    market: true,
    limit: { default: 50, max: 500 },
    estimate(o) {
      return PRICE.labs(lim(o, this) + 1);
    },
    async fetch(env, target, m, o) {
      // One more than asked: the target itself comes back as the first row and is left out.
      const r = await live(env, "competitors", "/v3/dataforseo_labs/google/competitors_domain/live", {
        target, ...m, limit: lim(o, DEFS.competitors) + 1, exclude_top_domains: true, order_by: ["intersections,desc"],
      });
      return { summary: null, rows: parseCompetitors(r.result, target), available: total(r.result), cost: r.cost };
    },
  },
  "content-gap": {
    subject: "domain",
    market: true,
    competitors: true,
    limit: { default: 100, max: 1000 },
    estimate(o) {
      return (o.competitors?.length ?? 1) * PRICE.labs(lim(o, this));
    },
    async fetch(env, target, m, o) {
      const comps = o.competitors ?? [];
      let cost = 0;
      const by: Record<string, ReturnType<typeof gapKeywords>> = {};
      // Keywords each competitor ranks for and the target does not, one request per competitor.
      await Promise.all(comps.map(async (c) => {
        const r = await live(env, "content-gap", "/v3/dataforseo_labs/google/domain_intersection/live", {
          target1: c, target2: target, intersections: false, ...m, limit: lim(o, DEFS["content-gap"]),
          // Where the competitor is on the first two pages, the keywords that bring it the most visits first.
          filters: [["first_domain_serp_element.rank_group", "<=", 20]],
          order_by: ["first_domain_serp_element.etv,desc"],
        });
        cost += r.cost;
        by[c] = gapKeywords(r.result);
      }));
      const ordered = Object.fromEntries(comps.map((c) => [c, by[c] ?? []]));
      return { summary: { competitors: comps }, rows: mergeGap(ordered).slice(0, 2000), available: null, cost };
    },
  },
  backlinks: {
    subject: "domain",
    market: false,
    limit: { default: 100, max: 1000 },
    estimate(o) {
      return PRICE.backlinks(lim(o, this));
    },
    async fetch(env, target, _m, o) {
      const r = await live(env, "backlinks", "/v3/backlinks/backlinks/live", {
        target, ...BACKLINKS, limit: lim(o, DEFS.backlinks),
        // One link per linking domain reads like a list of sites; broken ones are listed one by one.
        mode: o.broken ? "as_is" : "one_per_domain",
        ...(o.broken ? { filters: ["is_broken", "=", true] } : {}),
        order_by: ["domain_from_rank,desc"],
      });
      return { summary: null, rows: parseBacklinks(r.result), available: total(r.result), cost: r.cost };
    },
  },
  "referring-domains": {
    subject: "domain",
    market: false,
    limit: { default: 100, max: 1000 },
    estimate(o) {
      return PRICE.backlinks(lim(o, this));
    },
    async fetch(env, target, _m, o) {
      const r = await live(env, "referring-domains", "/v3/backlinks/referring_domains/live", {
        target, ...BACKLINKS, limit: lim(o, DEFS["referring-domains"]), order_by: ["rank,desc"],
      });
      return { summary: null, rows: parseReferringDomains(r.result), available: total(r.result), cost: r.cost };
    },
  },
  anchors: {
    subject: "domain",
    market: false,
    limit: { default: 100, max: 1000 },
    estimate(o) {
      return PRICE.backlinks(lim(o, this));
    },
    async fetch(env, target, _m, o) {
      const r = await live(env, "anchors", "/v3/backlinks/anchors/live", {
        target, ...BACKLINKS, limit: lim(o, DEFS.anchors), order_by: ["referring_domains,desc"],
      });
      return { summary: null, rows: parseAnchors(r.result), available: total(r.result), cost: r.cost };
    },
  },
  "link-intersect": {
    subject: "domain",
    market: false,
    competitors: true,
    limit: { default: 100, max: 1000 },
    estimate(o) {
      return PRICE.backlinks(lim(o, this));
    },
    async fetch(env, target, _m, o) {
      const comps = o.competitors ?? [];
      // Sites linking to every competitor and not to the target: the likeliest to link to it too.
      const r = await live(env, "link-intersect", "/v3/backlinks/domain_intersection/live", {
        targets: Object.fromEntries(comps.map((c, i) => [String(i + 1), c])),
        exclude_targets: [target],
        include_subdomains: true,
        backlinks_status_type: "live",
        rank_scale: "one_thousand",
        limit: lim(o, DEFS["link-intersect"]),
      });
      return { summary: { competitors: comps }, rows: parseLinkIntersect(r.result, comps), available: total(r.result), cost: r.cost };
    },
  },
  keyword: {
    subject: "keyword",
    market: true,
    // DataForSEO keeps roughly one result page per keyword a month; a live page is fetched only when it has none.
    estimate: () => PRICE.labs(1) + PRICE.labsSerps(13) + PRICE.serpLive(10),
    async fetch(env, keyword, m) {
      const [overview, history] = await Promise.all([
        live(env, "keyword", "/v3/dataforseo_labs/google/keyword_overview/live", { keywords: [keyword], ...m, include_serp_info: true }),
        live(env, "keyword", "/v3/dataforseo_labs/google/historical_serps/live", { keyword, ...m, date_from: monthsAgo(12) }),
      ]);
      let cost = overview.cost + history.cost;
      let page = latestSerp(history.result);
      let serpNote: string | null = null;
      if (!page?.rows.length) {
        // Best effort: the keyword's numbers still stand when Google's page cannot be read.
        try {
          const now = await live(env, "keyword", "/v3/serp/google/organic/live/advanced", { keyword, ...m, depth: 10 });
          cost += now.cost;
          page = parseSerp(now.result);
        } catch (err) {
          if (err instanceof DfsError && (err.kind === "funds" || err.kind === "not_connected")) throw err;
          serpNote = err instanceof Error ? err.message : String(err);
          page = { rows: [], features: [], checked_at: null };
        }
      }
      const item = (overview.result as { items?: unknown[] } | null)?.items?.[0];
      return {
        summary: { metrics: item ? keywordDetail(item) : null, features: page.features, checked_at: page.checked_at, serp_note: serpNote, history: parseSerpHistory(history.result) },
        rows: page.rows,
        available: null,
        cost,
      };
    },
  },
  "keyword-ideas": {
    subject: "keyword",
    market: true,
    limit: { default: 100, max: 1000 },
    estimate(o) {
      return PRICE.labs(lim(o, this));
    },
    async fetch(env, keyword, m, o) {
      const limit = lim(o, DEFS["keyword-ideas"]);
      const order_by = ["keyword_info.search_volume,desc"];
      const source = o.source ?? "suggestions";
      const r =
        source === "related"
          ? await live(env, "keyword-ideas", "/v3/dataforseo_labs/google/related_keywords/live", { keyword, ...m, depth: 2, limit, order_by: ["keyword_data.keyword_info.search_volume,desc"] })
          : source === "ideas"
            ? await live(env, "keyword-ideas", "/v3/dataforseo_labs/google/keyword_ideas/live", { keywords: [keyword], ...m, limit, order_by })
            : await live(env, "keyword-ideas", "/v3/dataforseo_labs/google/keyword_suggestions/live", { keyword, ...m, include_seed_keyword: true, limit, order_by });
      const rows = parseKeywordList(r.result);
      return { summary: { clusters: clusters(rows).slice(0, 200), questions: rows.filter((x) => isQuestion(x.keyword)).length }, rows, available: total(r.result), cost: r.cost };
    },
  },
  batch: {
    subject: "domains",
    market: true,
    estimate: (_o, subject) => {
      const n = subject.split("\n").length;
      return PRICE.labs(n) + 2 * PRICE.backlinks(n);
    },
    async fetch(env, subject, m) {
      const targets = subject.split("\n");
      const [traffic, ranks, refs] = await Promise.all([
        live(env, "batch", "/v3/dataforseo_labs/google/bulk_traffic_estimation/live", { targets, ...m, item_types: ["organic", "paid"] }),
        live(env, "batch", "/v3/backlinks/bulk_ranks/live", { targets, rank_scale: "one_thousand" }),
        live(env, "batch", "/v3/backlinks/bulk_referring_domains/live", { targets }),
      ]);
      return { summary: null, rows: mergeBatch(targets, traffic.result, ranks.result, refs.result), available: null, cost: traffic.cost + ranks.cost + refs.cost };
    },
  },
};

export const defOf = (kind: Kind) => DEFS[kind];

// ── Normalising a request ──────────────────────────────────────────

export interface ReportRequest {
  kind: Kind;
  subject: string;
  market: Market | null;
  options: Options;
}

/** Cleans what a caller asked for into one canonical request, or says what is wrong with it. */
export function normalise(kind: Kind, rawSubject: string, market: Market, raw: Options): ReportRequest | { error: string } {
  const d = DEFS[kind];
  let subject = "";
  if (d.subject === "domain") subject = bareDomain(rawSubject);
  else if (d.subject === "keyword") subject = rawSubject.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200);
  else subject = domainList(rawSubject).join("\n");
  if (!subject) return { error: d.subject === "keyword" ? "Type a keyword" : "Type a domain, such as example.com" };
  if (d.subject === "domain" && !subject.includes(".")) return { error: `"${rawSubject}" is not a domain` };

  const options: Options = {};
  if (d.limit) options.limit = lim(raw, d);
  if (d.competitors) {
    const comps = (raw.competitors ?? []).map(bareDomain).filter((c) => c.includes(".") && c !== subject);
    options.competitors = [...new Set(comps)].slice(0, kind === "link-intersect" ? 20 : 5);
    if (!options.competitors.length) return { error: "Add at least one competitor domain" };
  }
  if (kind === "backlinks" && raw.broken) options.broken = true;
  if (kind === "keyword-ideas") options.source = raw.source === "related" || raw.source === "ideas" ? raw.source : "suggestions";
  return { kind, subject, market: d.market ? market : null, options };
}

export const estimate = (r: ReportRequest) => DEFS[r.kind].estimate(r.options, r.subject);

async function cacheKey(r: ReportRequest): Promise<string> {
  const parts = [r.kind, r.subject, r.market?.location_code ?? "", r.market?.language_code ?? "", JSON.stringify(r.options, Object.keys(r.options).sort())];
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("|")));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Saved reports ──────────────────────────────────────────────────

export interface ReportRow {
  id: string;
  kind: Kind;
  subject: string;
  cache_key: string;
  location_code: number | null;
  language_code: string | null;
  params: string;
  data: string;
  cost: number;
  fetched_at: string;
}

export interface SavedData {
  summary: unknown;
  rows: Record<string, unknown>[];
  available: number | null;
}

/** The newest saved copy of exactly this request, or null when it was never fetched. */
export async function latest(r: ReportRequest): Promise<ReportRow | null> {
  return (await get<ReportRow>("SELECT * FROM reports WHERE cache_key = ? ORDER BY fetched_at DESC LIMIT 1", [await cacheKey(r)])) ?? null;
}

/** Fetches the report from DataForSEO now and saves it. */
export async function fetchReport(env: ConnectionsEnv, r: ReportRequest, market: Market): Promise<ReportRow> {
  const got = await DEFS[r.kind].fetch(env, r.subject, r.market ?? market, r.options);
  const id = newId();
  await run(
    "INSERT INTO reports (id, kind, subject, cache_key, location_code, language_code, params, data, cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, r.kind, r.subject, await cacheKey(r), r.market?.location_code ?? null, r.market?.language_code ?? null, JSON.stringify(r.options),
      JSON.stringify({ summary: got.summary, rows: got.rows, available: got.available }), got.cost],
  );
  return (await get<ReportRow>("SELECT * FROM reports WHERE id = ?", [id]))!;
}

export const getReport = async (id: string) => (await get<ReportRow>("SELECT * FROM reports WHERE id = ?", [id])) ?? null;

/** Saved reports, newest first, without their rows. */
export async function listSaved(kinds: Kind[], offset: number, limit: number) {
  const marks = kinds.map(() => "?").join(", ");
  const rows = await query<Omit<ReportRow, "data" | "cache_key">>(
    `SELECT id, kind, subject, location_code, language_code, params, cost, fetched_at FROM reports WHERE kind IN (${marks}) ORDER BY fetched_at DESC LIMIT ? OFFSET ?`,
    [...kinds, limit + 1, offset],
  );
  return { items: rows.slice(0, limit).map((r) => ({ ...r, options: parseJson(r.params, {}) })), more: rows.length > limit };
}

/** The saved copies of one domain's overview, oldest first: the points of its trend. Its scheduled readings are weekly or daily. */
export async function overviewSeries(domain: string, m: Market, max = 26) {
  const rows = await query<{ data: string; fetched_at: string; cost: number }>(
    "SELECT data, fetched_at, cost FROM reports WHERE kind = 'overview' AND subject = ? AND location_code = ? AND language_code = ? ORDER BY fetched_at DESC LIMIT ?",
    [domain, m.location_code, m.language_code, max],
  );
  return rows.reverse().map((r) => ({ fetched_at: r.fetched_at, summary: parseJson<SavedData>(r.data, { summary: null, rows: [], available: null }).summary }));
}

// ── Reading a saved report's rows ──────────────────────────────────

export interface View {
  offset: number;
  limit: number;
  sort?: string;
  dir?: "asc" | "desc";
  /** Rows containing this text in any of their text fields. */
  q?: string;
  /** Keyword lists: one cluster only. */
  cluster?: string;
  /** Keyword lists: questions only. */
  questions?: boolean;
  intent?: string;
}

/** One page of a saved report's rows, filtered and sorted. Missing values sort last either way. */
export function page(rows: Record<string, unknown>[], v: View) {
  let out = rows;
  const q = v.q?.trim().toLowerCase();
  if (q) out = out.filter((r) => Object.values(r).some((x) => typeof x === "string" && x.toLowerCase().includes(q)));
  if (v.cluster) out = out.filter((r) => r.cluster === v.cluster);
  if (v.questions) out = out.filter((r) => typeof r.keyword === "string" && isQuestion(r.keyword));
  if (v.intent) out = out.filter((r) => r.intent === v.intent);
  if (v.sort) {
    const k = v.sort;
    const sign = v.dir === "asc" ? 1 : -1;
    out = [...out].sort((a, b) => {
      const x = a[k];
      const y = b[k];
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      if (typeof x === "number" && typeof y === "number") return (x - y) * sign;
      return String(x).localeCompare(String(y)) * sign;
    });
  }
  return { total: out.length, rows: out.slice(v.offset, v.offset + v.limit) };
}
