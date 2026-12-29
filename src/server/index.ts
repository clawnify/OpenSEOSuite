import { lookupCost, trackCost } from "../shared/price.js";
import { cleanView, DEFAULT_VIEW, MEASURE_IDS, PERIODS } from "../shared/trend.js";
import { createApp, createRoute, z, caller, pageParams, PageQuery, user, widgets, type Widget } from "@clawnify/app";
import { verifyDelivery } from "@clawnify/queue";
import type { Context } from "hono";
import type { CredentialBinding } from "@clawnify/connections";
import { auditCost, auditList, isList, listLabel, MAX_PAGES, startAudit } from "./audits.js";
import { account, dataforseoConnected, DfsError, markets, PRICE, usd, type DfsErrorKind } from "./dfs.js";
import {
  addFromRows, addTyped, allKeywords, createList, deleteList, getList, listKeywords, listLists, listTotals, LOOKUP_PER_CALL, plan, refresh,
  removeKeywords, renameList, staleCount, toCsv,
} from "./lists.js";
import type { KeywordRow } from "./parse.js";
import { addKeywords, buckets, checkNow, MAX_TRACKED, monthlyCost } from "./ranks.js";
import {
  defOf, estimate, fetchReport, getReport, isKind, KINDS, latest, listSaved, normalise, overviewSeries, page,
  type Kind, type Market, type Options, type ReportRow, type SavedData, type View,
} from "./reports.js";
import { ensureBooked, stepAndBook, stepSoon } from "./steps.js";
import {
  bareDomain, get, getProject, getSettings, keywordList, listProjects, newId, parseJson, query, run,
  type AuditRow, type Project, type Settings, type TrackedRow,
} from "./store.js";

// In production Clawnify injects the CREDENTIALS broker binding (DataForSEO),
// CLAWNIFY_ORG_ID and the org token (CLAWNIFY_TOKEN, for the platform queue).
// The URLs are only set off-platform, to point them at a local stand-in.
type Env = {
  Bindings: {
    DB: D1Database;
    CREDENTIALS?: CredentialBinding;
    CLAWNIFY_ORG_ID?: string;
    CLAWNIFY_TOKEN?: string;
    CLAWNIFY_API_URL?: string;
    CLAWNIFY_QUEUE_URL?: string;
    CLAWNIFY_SERVICES_URL?: string;
  };
};
type C = Context<Env>;

const app = createApp<Env>({
  title: "OpenSEOSuite",
  version: "1.0.0",
  description:
    "SEO research on your own DataForSEO account: keyword research, any domain's organic keywords, top pages, competitors and backlinks, content gap, batch analysis, daily rank tracking and site audits. Every report is saved, so opening it again costs nothing.",
});

// ── Shared pieces ──────────────────────────────────────────────────

/** People, the workspace's agents and API tokens may change things and spend; other callers only read. */
const mayWrite = (c: C) => ["user", "api", "agent"].includes(caller(c) ?? "");
const originOf = (c: C) => new URL(c.req.url).origin;
const READ_ONLY = { error: "Sign in to change this." };

const STATUS: Record<DfsErrorKind, 400 | 409 | 429 | 502> = {
  not_connected: 409, funds: 409, access: 409, backlinks_access: 409, limit: 429, input: 400, provider: 502,
};
const fail = (c: C, err: unknown) => {
  if (err instanceof DfsError) return c.json({ error: err.message, reason: err.kind }, STATUS[err.kind]);
  return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
};

const Out = z.object({}).passthrough();
const ErrorOut = z.object({ error: z.string() }).passthrough().openapi("Error");
const json = (schema: z.ZodTypeAny, description: string) => ({ content: { "application/json": { schema } }, description });
const RESPONSES = {
  200: json(Out, "OK"),
  400: json(ErrorOut, "The request is not usable"),
  402: json(ErrorOut, "The DataForSEO balance is below the estimate"),
  403: json(ErrorOut, "Only signed-in people and the workspace's agents may do this"),
  404: json(ErrorOut, "Not found"),
  409: json(ErrorOut, "Needs confirming (needs_confirm, estimate), or DataForSEO is not connected or short of funds (reason)"),
  429: json(ErrorOut, "DataForSEO is limiting requests"),
  500: json(ErrorOut, "Something failed"),
  502: json(ErrorOut, "DataForSEO failed"),
};
const body = (schema: z.ZodTypeAny) => ({ body: { content: { "application/json": { schema } }, required: true } });
const Id = z.object({ id: z.string() });

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
const domains = (v: unknown) =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,]+/) : []).filter((x): x is string => typeof x === "string").map(bareDomain).filter((d) => d.includes("."));

/** Paid work above the confirm threshold waits for confirm: true, and for a balance that covers it. */
async function guard(c: C, cost: number, confirm: unknown) {
  const s = await getSettings();
  if (cost <= s.confirm_over) return null;
  if (confirm !== true) {
    return c.json({ error: `This costs about ${usd(cost)} on your DataForSEO account. Send confirm: true to run it.`, needs_confirm: true, estimate: cost }, 409);
  }
  const acct = await account(c.env).catch(() => null);
  if (acct?.balance !== null && acct?.balance !== undefined && acct.balance < cost) {
    return c.json({ error: `This costs about ${usd(cost)} and your DataForSEO balance is ${usd(acct.balance)}. Top it up at app.dataforseo.com.`, reason: "funds", estimate: cost }, 402);
  }
  return null;
}

const market = (s: Settings, loc: unknown, lang: unknown) => ({
  location_code: num(loc) ?? s.location_code,
  language_code: typeof lang === "string" && /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(lang) ? lang : s.language_code,
});

// ── Status and settings ────────────────────────────────────────────

async function spendSince(iso: string) {
  return (await get<{ total: number | null }>("SELECT SUM(cost) AS total FROM spend WHERE created_at >= ?", [iso]))?.total ?? 0;
}

app.openapi(createRoute({ method: "get", path: "/api/status", summary: "Whether DataForSEO is connected, its balance, what this app spent, and the background schedule", responses: RESPONSES }), async (c) => {
  try {
    const s = await getSettings();
    const connected = await dataforseoConnected(c.env).catch(() => false);
    let login: string | null = null;
    let balance: number | null = null;
    let problem: string | null = null;
    if (connected) {
      try {
        ({ login, balance } = await account(c.env));
      } catch (err) {
        problem = err instanceof Error ? err.message : String(err);
      }
    }
    await ensureBooked(c.env, originOf(c)).catch(() => undefined);
    const now = new Date();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    return c.json({
      dataforseo: { connected, login, balance, problem },
      spend: { today: await spendSince(day), month: await spendSince(month), all: await spendSince("") },
      settings: s,
      next_step_at: s.next_step_at,
      last_error: s.last_error,
    }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

const SettingsPatch = z.object({
  location_code: z.number().int().optional(),
  language_code: z.string().optional(),
  confirm_over: z.number().min(0).max(100).optional(),
  rank_cadence: z.enum(["daily", "weekly", "off"]).optional(),
  rank_depth: z.number().int().optional().openapi({ description: "Results checked per keyword: 10, 20, 50 or 100. Each 10 costs the same again." }),
  snapshot_cadence: z.enum(["daily", "weekly", "off"]).optional().openapi({ description: "How often each site's numbers are read: daily (about $1.10 a site a month), weekly (about $0.16) or off" }),
  audit_max_pages: z.number().int().optional(),
  audit_javascript: z.boolean().optional(),
});

app.openapi(createRoute({ method: "get", path: "/api/settings", summary: "The default market, confirm threshold, schedules and audit defaults", responses: RESPONSES }), async (c) => c.json({ settings: await getSettings() }, 200));

app.openapi(createRoute({ method: "patch", path: "/api/settings", summary: "Change settings; send only the fields to change", request: body(SettingsPatch), responses: RESPONSES }), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const b = (await c.req.json().catch(() => ({}))) as z.infer<typeof SettingsPatch>;
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => {
    sets.push(`${col} = ?`);
    vals.push(v);
  };
  if (num(b.location_code) !== undefined) set("location_code", Math.round(num(b.location_code)!));
  if (typeof b.language_code === "string" && /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(b.language_code)) set("language_code", b.language_code);
  if (num(b.confirm_over) !== undefined) set("confirm_over", Math.min(100, Math.max(0, num(b.confirm_over)!)));
  if (b.rank_cadence && ["daily", "weekly", "off"].includes(b.rank_cadence)) set("rank_cadence", b.rank_cadence);
  if (num(b.rank_depth) !== undefined) set("rank_depth", [10, 20, 50, 100].includes(num(b.rank_depth)!) ? num(b.rank_depth) : 10);
  if (b.snapshot_cadence === "off") set("snapshot_cadence", "off");
  else if (b.snapshot_cadence === "daily" || b.snapshot_cadence === "weekly") {
    set("snapshot_cadence", "weekly");
    set("snapshot_daily", b.snapshot_cadence === "daily" ? 1 : 0);
  }
  if (num(b.audit_max_pages) !== undefined) set("audit_max_pages", Math.min(MAX_PAGES, Math.max(1, Math.round(num(b.audit_max_pages)!))));
  if (typeof b.audit_javascript === "boolean") set("audit_javascript", b.audit_javascript ? 1 : 0);
  await getSettings();
  if (sets.length) await run(`UPDATE settings SET ${sets.join(", ")} WHERE id = 1`, vals);
  await stepSoon(c.env, originOf(c)).catch(() => undefined);
  return c.json({ settings: await getSettings() }, 200);
});

// Each person's own choices, such as how they last left the site chart. They
// follow the person to any device and change nothing for anyone else.
const ChartViewBody = z.object({
  measures: z.array(z.enum(MEASURE_IDS as [string, ...string[]])).min(1).openapi({ description: "Ticked measures: traffic, value, keywords, links" }),
  period: z.enum(PERIODS.map((p) => p.id) as [string, ...string[]]),
  compare: z.enum(["none", "period", "year"]),
  table: z.boolean().openapi({ description: "true shows the numbers as a table instead of the chart" }),
});

app.openapi(createRoute({ method: "get", path: "/api/preferences", summary: "The caller's own chart choices (measures, period, compare, chart or table). Free", responses: RESPONSES }), async (c) => {
  const u = user(c);
  if (!u) return c.json({ chart: DEFAULT_VIEW, saves: false }, 200);
  const row = await get<{ chart: string }>("SELECT chart FROM preferences WHERE user_id = ?", [u.id]);
  return c.json({ chart: cleanView(row ? parseJson(row.chart, {}) : {}), saves: true }, 200);
});

app.openapi(createRoute({ method: "put", path: "/api/preferences", summary: "Save the caller's own chart choices. Changes nothing for anyone else", request: body(z.object({ chart: ChartViewBody })), responses: RESPONSES }), async (c) => {
  const u = user(c);
  if (!u) return c.json({ error: "Only a signed-in person has preferences to save." }, 403);
  const b = (await c.req.json().catch(() => ({}))) as { chart?: unknown };
  const chart = cleanView(b.chart);
  await run(
    `INSERT INTO preferences (user_id, chart) VALUES (?, ?)
     ON CONFLICT (user_id) DO UPDATE SET chart = excluded.chart, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [u.id, JSON.stringify(chart)],
  );
  return c.json({ chart, saves: true }, 200);
});

app.openapi(createRoute({
  method: "get", path: "/api/markets", summary: "Countries and languages DataForSEO has data for (location_code, language codes)",
  request: { query: PageQuery }, responses: RESPONSES,
}), async (c) => {
  try {
    const { page: p, limit, offset, search } = pageParams(c.req.valid("query"), { defaultLimit: 200, maxLimit: 200 });
    // The list is free; it is kept for a month so the picker opens without asking DataForSEO.
    const cached = await get<{ data: string; fetched_at: string }>("SELECT data, fetched_at FROM reports WHERE kind = 'markets' ORDER BY fetched_at DESC LIMIT 1");
    let all = cached && Date.now() - Date.parse(cached.fetched_at) < 30 * 86_400_000 ? parseJson<Awaited<ReturnType<typeof markets>>>(cached.data, []) : null;
    // A list saved before markets carried their country code is fetched again, so flags show.
    if (!all?.length || !("iso" in all[0])) {
      const old = all?.length ? all : null;
      try {
        all = await markets(c.env);
        await run("DELETE FROM reports WHERE kind = 'markets'");
        await run("INSERT INTO reports (id, kind, subject, cache_key, data) VALUES (?, 'markets', 'all', 'markets', ?)", [newId(), JSON.stringify(all)]);
      } catch (err) {
        // The old list without flags beats no picker at all.
        if (!old) throw err;
        all = old;
      }
    }
    const q = search.toLowerCase();
    const hits = q ? all.filter((m) => m.name.toLowerCase().includes(q)) : all;
    return c.json({ markets: hits.slice(offset, offset + limit), total: hits.length, page: p, limit }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

app.openapi(createRoute({
  method: "get", path: "/api/spend", summary: "What each DataForSEO call cost, newest first",
  request: { query: PageQuery }, responses: RESPONSES,
}), async (c) => {
  const { page: p, limit, offset } = pageParams(c.req.valid("query"));
  const items = await query("SELECT kind, endpoint, cost, created_at FROM spend ORDER BY created_at DESC LIMIT ? OFFSET ?", [limit, offset]);
  const n = await get<{ n: number }>("SELECT COUNT(*) AS n FROM spend");
  return c.json({ items, total: n?.n ?? 0, page: p, limit }, 200);
});

// ── Reports ────────────────────────────────────────────────────────

const KindParam = z.object({ kind: z.enum(KINDS).openapi({ description: "Which report" }) });

const ReportQuery = PageQuery.extend({
  subject: z.string().openapi({ description: "A domain (example.com), a keyword, or for batch a list of domains separated by commas" }),
  location_code: z.string().optional().openapi({ description: "Market; defaults to the setting (2840 = United States)" }),
  language_code: z.string().optional(),
  rows: z.string().optional().openapi({ description: "How many rows to fetch from DataForSEO (default 100, up to 1000); more rows cost more" }),
  competitors: z.string().optional().openapi({ description: "content-gap and link-intersect: competitor domains, comma-separated" }),
  broken: z.string().optional().openapi({ description: "backlinks: 1 for broken backlinks only" }),
  source: z.enum(["suggestions", "related", "ideas"]).optional().openapi({ description: "keyword-ideas: matching terms (suggestions), related searches, or ideas" }),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  cluster: z.string().optional(),
  questions: z.string().optional(),
  intent: z.string().optional(),
});

const ReportBody = z.object({
  subject: z.string(),
  location_code: z.number().int().optional(),
  language_code: z.string().optional(),
  rows: z.number().int().optional(),
  competitors: z.array(z.string()).optional(),
  broken: z.boolean().optional(),
  source: z.enum(["suggestions", "related", "ideas"]).optional(),
  confirm: z.boolean().optional().openapi({ description: "Required when the estimate is above the confirm threshold" }),
});

function meta(r: ReportRow, data: SavedData) {
  return {
    id: r.id, kind: r.kind, subject: r.subject, location_code: r.location_code, language_code: r.language_code,
    options: parseJson<Options>(r.params, {}), cost: r.cost, fetched_at: r.fetched_at, summary: data.summary,
    rows_saved: data.rows.length, available: data.available,
  };
}

function viewOf(q: Record<string, string | undefined>, pg: { offset: number; limit: number; search: string }): View {
  return {
    offset: pg.offset, limit: pg.limit, q: pg.search || undefined, sort: q.sort || undefined, dir: q.dir === "asc" ? "asc" : "desc",
    cluster: q.cluster || undefined, questions: q.questions === "1" || q.questions === "true", intent: q.intent || undefined,
  };
}

function answer(c: C, r: ReportRow | null, extra: Record<string, unknown>, pg: { page: number; limit: number }, v: View) {
  if (!r) return c.json({ report: null, rows: [], total: 0, page: pg.page, limit: pg.limit, ...extra }, 200);
  const data = parseJson<SavedData>(r.data, { summary: null, rows: [], available: null });
  const { total, rows } = page(data.rows, v);
  return c.json({ report: meta(r, data), rows, total, page: pg.page, limit: pg.limit, ...extra }, 200);
}

app.openapi(createRoute({
  method: "get", path: "/api/reports/{kind}",
  summary: "The newest saved copy of a report, free. report is null when it was never fetched: estimate says what fetching it costs",
  request: { params: KindParam, query: ReportQuery }, responses: RESPONSES,
}), async (c) => {
  try {
    const kind = c.req.valid("param").kind as Kind;
    const q = c.req.valid("query");
    const s = await getSettings();
    const pg = pageParams(q, { defaultLimit: 50, maxLimit: 500 });
    const r = normalise(kind, q.subject, market(s, q.location_code, q.language_code), {
      limit: num(q.rows), competitors: domains(q.competitors), broken: q.broken === "1" || q.broken === "true", source: q.source,
    });
    if ("error" in r) return c.json({ error: r.error }, 400);
    const cost = estimate(r);
    return answer(c, await latest(r), { estimate: cost, needs_confirm: cost > s.confirm_over }, pg, viewOf(q, pg));
  } catch (err) {
    return fail(c, err);
  }
});

app.openapi(createRoute({
  method: "post", path: "/api/reports/{kind}",
  summary: "Fetch a report from DataForSEO now (this spends) and save it. Returns it as GET does",
  request: { params: KindParam, ...body(ReportBody) }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  try {
    const kind = c.req.valid("param").kind as Kind;
    const b = (await c.req.json().catch(() => ({}))) as z.infer<typeof ReportBody>;
    const s = await getSettings();
    const r = normalise(kind, typeof b.subject === "string" ? b.subject : "", market(s, b.location_code, b.language_code), {
      limit: num(b.rows), competitors: domains(b.competitors), broken: b.broken === true, source: b.source,
    });
    if ("error" in r) return c.json({ error: r.error }, 400);
    const cost = estimate(r);
    const stop = await guard(c, cost, b.confirm);
    if (stop) return stop;
    const saved = await fetchReport(c.env, r, s);
    const pg = { page: 1, limit: 50, offset: 0 };
    return answer(c, saved, { estimate: cost, needs_confirm: false }, pg, { offset: 0, limit: 50 });
  } catch (err) {
    return fail(c, err);
  }
});

app.openapi(createRoute({
  method: "get", path: "/api/saved-reports", summary: "Saved reports, newest first, without their rows",
  request: { query: PageQuery.extend({ kind: z.string().optional().openapi({ description: "One kind, or several comma-separated" }) }) }, responses: RESPONSES,
}), async (c) => {
  const q = c.req.valid("query");
  const { page: p, limit, offset } = pageParams(q);
  const kinds = (q.kind ?? "").split(",").filter(isKind);
  const { items, more } = await listSaved(kinds.length ? kinds : [...KINDS], offset, limit);
  return c.json({ items, more, page: p, limit }, 200);
});

app.openapi(createRoute({
  method: "get", path: "/api/saved-reports/{id}", summary: "One saved copy of a report, with a page of its rows",
  request: { params: Id, query: ReportQuery.omit({ subject: true }) }, responses: RESPONSES,
}), async (c) => {
  const r = await getReport(c.req.valid("param").id);
  if (!r || !isKind(r.kind)) return c.json({ error: "No such report" }, 404);
  const q = c.req.valid("query");
  const pg = pageParams(q, { defaultLimit: 50, maxLimit: 500 });
  return answer(c, r, {}, pg, viewOf(q, pg));
});

app.openapi(createRoute({
  method: "get", path: "/api/estimate/{kind}", summary: "What a report would cost, without fetching it",
  request: { params: KindParam, query: ReportQuery.pick({ subject: true, rows: true, competitors: true, source: true }) }, responses: RESPONSES,
}), async (c) => {
  const kind = c.req.valid("param").kind as Kind;
  const q = c.req.valid("query");
  const s = await getSettings();
  const r = normalise(kind, q.subject, s, { limit: num(q.rows), competitors: domains(q.competitors), source: q.source });
  if ("error" in r) return c.json({ error: r.error }, 400);
  const cost = estimate(r);
  return c.json({ estimate: cost, needs_confirm: cost > s.confirm_over, rows: defOf(kind).limit ?? null }, 200);
});

// ── A site's numbers over time ─────────────────────────────────────

type Reading = { at: string; traffic: number | null; keywords: number | null; value: number | null; rank: number | null; referring_domains: number | null; backlinks: number | null };

/** A site's own readings, oldest first: the overview copies saved when it was opened or refreshed on schedule. */
async function readings(domain: string, m: Market, max: number): Promise<Reading[]> {
  return (await overviewSeries(domain, m, max)).map((x) => {
    const sm = x.summary as Summary;
    return {
      at: x.fetched_at,
      traffic: sm?.organic?.traffic ?? null,
      keywords: sm?.organic?.keywords ?? null,
      value: sm?.organic?.value ?? null,
      rank: sm?.backlinks?.rank ?? null,
      referring_domains: sm?.backlinks?.referring_domains ?? null,
      backlinks: sm?.backlinks?.backlinks ?? null,
    };
  });
}

/** The newest saved copy of a series report, with its rows, or null. */
async function savedSeries<R>(kind: "history" | "links-history", domain: string, s: Settings) {
  const r = normalise(kind, domain, s, {});
  if ("error" in r) return { saved: null, estimate: 0 };
  const row = await latest(r);
  const data = row ? parseJson<SavedData>(row.data, { summary: null, rows: [], available: null }) : null;
  return { saved: row && data ? { fetched_at: row.fetched_at, cost: row.cost, rows: data.rows as R[] } : null, estimate: estimate(r) };
}

app.openapi(createRoute({
  method: "get", path: "/api/trend",
  summary: "A site's numbers over time, free: traffic, value and keywords by month (when the history was fetched), linking sites by day (when fetched), and its own readings. Each null series says what fetching it costs",
  request: { query: z.object({ subject: z.string(), location_code: z.coerce.number().int().optional(), language_code: z.string().optional() }) }, responses: RESPONSES,
}), async (c) => {
  try {
    const q = c.req.valid("query");
    const s = await getSettings();
    const m = market(s, q.location_code, q.language_code);
    const domain = bareDomain(q.subject);
    if (!domain.includes(".")) return c.json({ error: "Type a domain, such as example.com" }, 400);
    const ms = { ...s, ...m };
    const [monthly, links] = await Promise.all([
      savedSeries<{ month: string; traffic: number | null; keywords: number | null; value: number | null }>("history", domain, ms),
      savedSeries<{ date: string; referring_domains: number | null; backlinks: number | null; rank: number | null }>("links-history", domain, ms),
    ]);
    const project = await get<{ id: string }>("SELECT id FROM projects WHERE domain = ?", [domain]);
    return c.json({
      domain,
      monthly: monthly.saved && { ...monthly.saved, rows: monthly.saved.rows.map((r) => ({ month: r.month, traffic: r.traffic, keywords: r.keywords, value: r.value })) },
      monthly_estimate: monthly.estimate,
      // Compact: one [date, linking sites, backlinks, rank] a day, about 2,900 of them.
      links: links.saved && { ...links.saved, rows: links.saved.rows.map((r) => [r.date, r.referring_domains, r.backlinks, r.rank]) },
      links_estimate: links.estimate,
      readings: await readings(domain, m, 800),
      project: project?.id ?? null,
      cadence: s.snapshot_cadence,
    }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

// ── Projects ───────────────────────────────────────────────────────

type Summary = {
  organic?: { keywords: number | null; traffic: number | null; value: number | null; top3: number | null } | null;
  backlinks?: { rank: number | null; backlinks: number | null; referring_domains: number | null } | null;
} | null;

/** A project as the dashboard shows it: its latest numbers, the ones before, the trend, rankings and audit. */
async function card(p: Project, s: Settings) {
  // Daily readings: a month of them; weekly: half a year.
  const points = await readings(p.domain, s, s.snapshot_cadence === "daily" ? 31 : 26);
  const history = await savedSeries<{ month: string; traffic: number | null }>("history", p.domain, s);
  const audits = await query<AuditRow>("SELECT * FROM audits WHERE project_id = ? ORDER BY started_at DESC LIMIT 6", [p.id]);
  const done = audits.filter((a) => a.status === "done");
  return {
    ...p,
    latest: points.at(-1) ?? null,
    previous: points.at(-2) ?? null,
    series: points,
    // The last 12 months of traffic, when the site's history was fetched: the card's chart until it has 4 readings.
    months: history.saved ? history.saved.rows.slice(-12).map((r) => ({ month: r.month, traffic: r.traffic })) : null,
    history_estimate: history.estimate,
    cadence: s.snapshot_cadence,
    tracked: await buckets(p.id),
    audit: done[0] ? { id: done[0].id, score: done[0].score, previous: done[1]?.score ?? null, finished_at: done[0].finished_at, pages: done[0].pages_crawled } : null,
    audit_running: audits.some((a) => a.status === "crawling"),
  };
}

const ProjectBody = z.object({
  domain: z.string(),
  name: z.string().optional(),
  competitors: z.array(z.string()).optional(),
});

app.openapi(createRoute({
  method: "get", path: "/api/projects", summary: "Your sites, with their latest numbers, trend, rankings and audit score",
  request: { query: PageQuery }, responses: RESPONSES,
}), async (c) => {
  const { page: p, limit, offset } = pageParams(c.req.valid("query"));
  const s = await getSettings();
  const all = await listProjects();
  const items = await Promise.all(all.slice(offset, offset + limit).map((x) => card(x, s)));
  return c.json({ projects: items, total: all.length, page: p, limit }, 200);
});

app.openapi(createRoute({
  method: "post", path: "/api/projects",
  summary: "Add a site. Its overview is fetched straight away (about $0.04) and read again weekly or daily, as the settings say",
  request: body(ProjectBody), responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const b = (await c.req.json().catch(() => ({}))) as z.infer<typeof ProjectBody>;
  const domain = bareDomain(typeof b.domain === "string" ? b.domain : "");
  if (!domain.includes(".")) return c.json({ error: "Type the site's domain, such as example.com" }, 400);
  if (await get("SELECT id FROM projects WHERE domain = ?", [domain])) return c.json({ error: `${domain} is already a project` }, 409);
  const id = newId();
  await run("INSERT INTO projects (id, domain, name) VALUES (?, ?, ?)", [id, domain, (typeof b.name === "string" ? b.name.trim() : "").slice(0, 100)]);
  for (const d of domains(b.competitors).filter((d) => d !== domain).slice(0, 10)) {
    await run("INSERT OR IGNORE INTO competitors (id, project_id, domain) VALUES (?, ?, ?)", [newId(), id, d]);
  }
  const s = await getSettings();
  let note: string | null = null;
  try {
    const r = normalise("overview", domain, s, {});
    if (!("error" in r)) await fetchReport(c.env, r, s);
  } catch (err) {
    note = err instanceof Error ? err.message : String(err);
  }
  await stepSoon(c.env, originOf(c)).catch(() => undefined);
  return c.json({ project: await card((await getProject(id))!, s), note }, 200);
});

app.openapi(createRoute({ method: "get", path: "/api/projects/{id}", summary: "One site with its numbers", request: { params: Id }, responses: RESPONSES }), async (c) => {
  const p = await getProject(c.req.valid("param").id);
  if (!p) return c.json({ error: "No such project" }, 404);
  return c.json({ project: await card(p, await getSettings()) }, 200);
});

app.openapi(createRoute({
  method: "patch", path: "/api/projects/{id}", summary: "Rename a site, or replace its competitors",
  request: { params: Id, ...body(ProjectBody.partial().omit({ domain: true })) }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const p = await getProject(c.req.valid("param").id);
  if (!p) return c.json({ error: "No such project" }, 404);
  const b = (await c.req.json().catch(() => ({}))) as { name?: unknown; competitors?: unknown };
  if (typeof b.name === "string") await run("UPDATE projects SET name = ? WHERE id = ?", [b.name.trim().slice(0, 100), p.id]);
  if (b.competitors !== undefined) {
    const list = domains(b.competitors).filter((d) => d !== p.domain).slice(0, 10);
    await run("DELETE FROM competitors WHERE project_id = ?", [p.id]);
    for (const d of list) await run("INSERT OR IGNORE INTO competitors (id, project_id, domain) VALUES (?, ?, ?)", [newId(), p.id, d]);
  }
  return c.json({ project: await getProject(p.id) }, 200);
});

app.openapi(createRoute({
  method: "delete", path: "/api/projects/{id}", summary: "Remove a site with its tracked keywords, rank history and audits. Saved reports stay",
  request: { params: Id }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const id = c.req.valid("param").id;
  // D1 enforces foreign keys, but each table is cleared explicitly so nothing depends on it.
  await run("DELETE FROM rank_checks WHERE keyword_id IN (SELECT id FROM tracked_keywords WHERE project_id = ?)", [id]);
  await run("DELETE FROM tracked_keywords WHERE project_id = ?", [id]);
  await run("DELETE FROM audits WHERE project_id = ?", [id]);
  await run("DELETE FROM competitors WHERE project_id = ?", [id]);
  await run("DELETE FROM projects WHERE id = ?", [id]);
  return c.json({ ok: true }, 200);
});

// ── Rank tracking ──────────────────────────────────────────────────

const TRACKED_SORTS = new Set(["keyword", "position", "volume", "kd", "best_position", "checked_at", "created_at"]);

app.openapi(createRoute({
  method: "get", path: "/api/projects/{id}/keywords", summary: "A site's tracked keywords with their position, change and best position",
  request: { params: Id, query: PageQuery.extend({ sort: z.string().optional(), dir: z.enum(["asc", "desc"]).optional(), band: z.enum(["1-3", "4-10", "11-20", "21+", "none"]).optional() }) },
  responses: RESPONSES,
}), async (c) => {
  const p = await getProject(c.req.valid("param").id);
  if (!p) return c.json({ error: "No such project" }, 404);
  const q = c.req.valid("query");
  const { page: pg, limit, offset, search } = pageParams(q, { defaultLimit: 50, maxLimit: 200 });
  const sort = TRACKED_SORTS.has(q.sort ?? "") ? q.sort! : "position";
  const dir = q.dir === "desc" ? "DESC" : "ASC";
  const where = ["project_id = ?"];
  const vals: unknown[] = [p.id];
  if (search) {
    where.push("keyword LIKE ?");
    vals.push(`%${search.toLowerCase()}%`);
  }
  const BANDS = { "1-3": "position BETWEEN 1 AND 3", "4-10": "position BETWEEN 4 AND 10", "11-20": "position BETWEEN 11 AND 20", "21+": "position > 20", none: "position IS NULL AND checked_at IS NOT NULL" };
  const band = q.band ? BANDS[q.band] : undefined;
  if (band) where.push(`(${band})`);
  const items = await query<TrackedRow>(
    `SELECT * FROM tracked_keywords WHERE ${where.join(" AND ")} ORDER BY ${sort} IS NULL, ${sort} ${dir}, keyword LIMIT ? OFFSET ?`,
    [...vals, limit, offset],
  );
  const n = await get<{ n: number }>(`SELECT COUNT(*) AS n FROM tracked_keywords WHERE ${where.join(" AND ")}`, vals);
  const s = await getSettings();
  const b = await buckets(p.id);
  return c.json({
    keywords: items, total: n?.n ?? 0, page: pg, limit, buckets: b,
    monthly_cost: monthlyCost(b.total, s), cadence: s.rank_cadence, depth: s.rank_depth,
  }, 200);
});

const KeywordsBody = z.object({
  keywords: z.union([z.string(), z.array(z.string())]).openapi({ description: "Keywords, one per line or as a list" }),
  location_code: z.number().int().optional(),
  language_code: z.string().optional(),
  confirm: z.boolean().optional(),
});

app.openapi(createRoute({
  method: "post", path: "/api/projects/{id}/keywords",
  summary: "Track keywords for a site: their volume is looked up now (about $0.012 per 100), then each is checked on Google on the rank schedule",
  request: { params: Id, ...body(KeywordsBody) }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  try {
    const p = await getProject(c.req.valid("param").id);
    if (!p) return c.json({ error: "No such project" }, 404);
    const b = (await c.req.json().catch(() => ({}))) as z.infer<typeof KeywordsBody>;
    const list = keywordList(b.keywords, MAX_TRACKED);
    if (!list.length) return c.json({ error: "Type at least one keyword" }, 400);
    const s = await getSettings();
    const cost = trackCost(list.length, s.rank_depth);
    const stop = await guard(c, cost, b.confirm);
    if (stop) return stop;
    const added = await addKeywords(c.env, p.id, list, market(s, b.location_code, b.language_code));
    await stepSoon(c.env, originOf(c)).catch(() => undefined);
    const total = (await buckets(p.id)).total;
    return c.json({ ...added, tracked: total, max: MAX_TRACKED, monthly_cost: monthlyCost(total, s) }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

app.openapi(createRoute({
  method: "post", path: "/api/projects/{id}/check", summary: "Check every tracked keyword of a site on Google now, outside the schedule",
  request: { params: Id, ...body(z.object({ confirm: z.boolean().optional() })) }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const p = await getProject(c.req.valid("param").id);
  if (!p) return c.json({ error: "No such project" }, 404);
  const b = (await c.req.json().catch(() => ({}))) as { confirm?: boolean };
  const s = await getSettings();
  const n = (await buckets(p.id)).total;
  const stop = await guard(c, n * PRICE.serpQueued(s.rank_depth), b.confirm);
  if (stop) return stop;
  const queued = await checkNow(p.id);
  await stepSoon(c.env, originOf(c)).catch(() => undefined);
  return c.json({ queued, estimate: queued * PRICE.serpQueued(s.rank_depth) }, 200);
});

app.openapi(createRoute({
  method: "get", path: "/api/keywords/{id}", summary: "One tracked keyword with its position history, newest first, and the results page of each check",
  request: { params: Id, query: PageQuery }, responses: RESPONSES,
}), async (c) => {
  const k = await get<TrackedRow>("SELECT * FROM tracked_keywords WHERE id = ?", [c.req.valid("param").id]);
  if (!k) return c.json({ error: "No such keyword" }, 404);
  const { page: pg, limit, offset } = pageParams(c.req.valid("query"), { defaultLimit: 90, maxLimit: 400 });
  const checks = await query<{ position: number | null; url: string | null; depth: number; top: string; features: string; checked_at: string }>(
    "SELECT position, url, depth, top, features, checked_at FROM rank_checks WHERE keyword_id = ? ORDER BY checked_at DESC LIMIT ? OFFSET ?",
    [k.id, limit, offset],
  );
  const n = await get<{ n: number }>("SELECT COUNT(*) AS n FROM rank_checks WHERE keyword_id = ?", [k.id]);
  return c.json({
    keyword: k,
    project: await getProject(k.project_id),
    checks: checks.map((x) => ({ ...x, top: parseJson(x.top, []), features: parseJson(x.features, []) })),
    total: n?.n ?? 0, page: pg, limit,
  }, 200);
});

app.openapi(createRoute({ method: "delete", path: "/api/keywords/{id}", summary: "Stop tracking a keyword and drop its history", request: { params: Id }, responses: RESPONSES }), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const id = c.req.valid("param").id;
  await run("DELETE FROM rank_checks WHERE keyword_id = ?", [id]);
  await run("DELETE FROM tracked_keywords WHERE id = ?", [id]);
  return c.json({ ok: true }, 200);
});

// ── Keyword lists ──────────────────────────────────────────────────

const LIST_REPORTS = new Set<Kind>(["keyword-ideas", "organic-keywords", "content-gap"]);
const listName = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, 100) : "");

app.openapi(createRoute({
  method: "get", path: "/api/lists", summary: "Keyword lists, most recently changed first, each with its keyword count and total monthly searches",
  request: { query: PageQuery.extend({
    location_code: z.string().optional().openapi({ description: "Only lists for this market (with language_code)" }),
    language_code: z.string().optional(),
  }) },
  responses: RESPONSES,
}), async (c) => {
  const q = c.req.valid("query");
  const { page: pg, limit, offset } = pageParams(q, { defaultLimit: 50, maxLimit: 200 });
  const loc = num(q.location_code);
  const { items, total } = await listLists({ location_code: loc, language_code: loc === undefined ? undefined : q.language_code, offset, limit });
  return c.json({ lists: items, total, page: pg, limit }, 200);
});

const ListBody = z.object({
  name: z.string().openapi({ description: "Up to 100 characters" }),
  location_code: z.number().int().optional().openapi({ description: "The market the keywords' numbers are for; defaults to the setting" }),
  language_code: z.string().optional(),
});

app.openapi(createRoute({
  method: "post", path: "/api/lists", summary: "Create an empty keyword list for one market. Free",
  request: body(ListBody), responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const b = (await c.req.json().catch(() => ({}))) as z.infer<typeof ListBody>;
  const name = listName(b.name);
  if (!name) return c.json({ error: "Give the list a name" }, 400);
  const s = await getSettings();
  return c.json({ list: await createList(name, market(s, b.location_code, b.language_code)) }, 200);
});

app.openapi(createRoute({
  method: "get", path: "/api/lists/{id}", summary: "One keyword list with totals over its keywords: count, monthly searches, average difficulty, and when their numbers were read",
  request: { params: Id }, responses: RESPONSES,
}), async (c) => {
  const l = await getList(c.req.valid("param").id);
  if (!l) return c.json({ error: "No such list" }, 404);
  const totals = await listTotals(l.id);
  return c.json({ list: l, totals, refresh_estimate: lookupCost(totals.keywords), per_call: LOOKUP_PER_CALL }, 200);
});

app.openapi(createRoute({
  method: "patch", path: "/api/lists/{id}", summary: "Rename a keyword list",
  request: { params: Id, ...body(z.object({ name: z.string() })) }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const l = await getList(c.req.valid("param").id);
  if (!l) return c.json({ error: "No such list" }, 404);
  const name = listName(((await c.req.json().catch(() => ({}))) as { name?: unknown }).name);
  if (!name) return c.json({ error: "Give the list a name" }, 400);
  await renameList(l.id, name);
  return c.json({ list: await getList(l.id) }, 200);
});

app.openapi(createRoute({ method: "delete", path: "/api/lists/{id}", summary: "Delete a keyword list and its keywords", request: { params: Id }, responses: RESPONSES }), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  await deleteList(c.req.valid("param").id);
  return c.json({ ok: true }, 200);
});

app.openapi(createRoute({
  method: "get", path: "/api/lists/{id}/keywords", summary: "A page of a list's keywords with their volume, difficulty, CPC, intent and 12-month trend. Free",
  request: { params: Id, query: PageQuery.extend({
    sort: z.enum(["keyword", "volume", "kd", "cpc", "trend", "added_at", "checked_at"]).optional(),
    dir: z.enum(["asc", "desc"]).optional(),
    intent: z.string().optional(),
  }) },
  responses: RESPONSES,
}), async (c) => {
  const l = await getList(c.req.valid("param").id);
  if (!l) return c.json({ error: "No such list" }, 404);
  const q = c.req.valid("query");
  const { page: pg, limit, offset, search } = pageParams(q, { defaultLimit: 50, maxLimit: 500 });
  const { rows, total } = await listKeywords(l.id, { offset, limit, search: search || undefined, intent: q.intent || undefined, sort: q.sort, dir: q.dir });
  return c.json({ rows, total, page: pg, limit }, 200);
});

const ListKeywordsBody = z.object({
  report_id: z.string().optional().openapi({ description: "Add from a saved keyword report (keyword ideas, organic keywords, content gap) with its numbers. Free" }),
  keywords: z.union([z.string(), z.array(z.string())]).optional().openapi({
    description: `With report_id: which of its keywords (all when left out). Alone: keywords to look up, one per line or as a list; new ones cost about $0.012 a request plus $0.00012 each, ${LOOKUP_PER_CALL.toLocaleString("en-US")} per call`,
  }),
  confirm: z.boolean().optional(),
});

app.openapi(createRoute({
  method: "post", path: "/api/lists/{id}/keywords",
  summary: "Add keywords to a list: from a saved report (free), or typed ones whose numbers are looked up now. Keywords already in the list are left as they are",
  request: { params: Id, ...body(ListKeywordsBody) }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  try {
    const l = await getList(c.req.valid("param").id);
    if (!l) return c.json({ error: "No such list" }, 404);
    const b = (await c.req.json().catch(() => ({}))) as z.infer<typeof ListKeywordsBody>;
    if (b.report_id) {
      const r = await getReport(b.report_id);
      if (!r) return c.json({ error: "No such report" }, 404);
      if (!LIST_REPORTS.has(r.kind)) return c.json({ error: "Only keyword reports can fill a list: keyword ideas, organic keywords or content gap" }, 400);
      const s = await getSettings();
      if ((r.location_code ?? s.location_code) !== l.location_code || (r.language_code ?? s.language_code) !== l.language_code) {
        return c.json({ error: "That report is for another market than this list, so its numbers would be wrong here. Add them to a list for the report's market." }, 400);
      }
      const rows = parseJson<SavedData>(r.data, { summary: null, rows: [], available: null }).rows as unknown as KeywordRow[];
      const wanted = b.keywords === undefined ? null : new Set(keywordList(b.keywords, rows.length || 1));
      const picked = wanted ? rows.filter((x) => wanted.has(x.keyword.toLowerCase())) : rows;
      const out = await addFromRows(l.id, picked, r.fetched_at);
      return c.json({ ...out, not_in_report: wanted ? wanted.size - picked.length : 0, cost: 0 }, 200);
    }
    const typed = keywordList(b.keywords, 50_000);
    if (!typed.length) return c.json({ error: "Type at least one keyword" }, 400);
    const p = await plan(l.id, typed);
    const stop = await guard(c, p.cost, b.confirm);
    if (stop) return stop;
    const out = p.fresh.length ? await addTyped(c.env, l, p.fresh) : { added: 0, no_data: 0, not_looked_up: 0, cost: 0, error: null, reason: null };
    return c.json({ ...out, already: p.present, refused: p.refused.slice(0, 50), refused_count: p.refused.length, over: p.over }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

app.openapi(createRoute({
  method: "post", path: "/api/lists/{id}/keywords/remove", summary: "Remove keywords from a list",
  request: { params: Id, ...body(z.object({ keywords: z.array(z.string()) })) }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  const l = await getList(c.req.valid("param").id);
  if (!l) return c.json({ error: "No such list" }, 404);
  const b = (await c.req.json().catch(() => ({}))) as { keywords?: unknown };
  const keywords = keywordList(b.keywords, 50_000);
  return c.json({ removed: await removeKeywords(l.id, keywords) }, 200);
});

app.openapi(createRoute({
  method: "post", path: "/api/lists/{id}/refresh",
  summary: `Read a list's numbers again from DataForSEO, oldest first, up to ${LOOKUP_PER_CALL.toLocaleString("en-US")} keywords a call. Send the since you got back until remaining is 0`,
  request: { params: Id, ...body(z.object({
    since: z.string().optional().openapi({ description: "When this refresh began (ISO time); keywords read after it are done. Defaults to now" }),
    confirm: z.boolean().optional(),
  })) },
  responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  try {
    const l = await getList(c.req.valid("param").id);
    if (!l) return c.json({ error: "No such list" }, 404);
    const b = (await c.req.json().catch(() => ({}))) as { since?: unknown; confirm?: boolean };
    const since = typeof b.since === "string" && !Number.isNaN(Date.parse(b.since)) ? new Date(b.since).toISOString() : new Date().toISOString();
    const stale = await staleCount(l.id, since);
    const stop = await guard(c, lookupCost(Math.min(stale, LOOKUP_PER_CALL)), b.confirm);
    if (stop) return stop;
    return c.json({ ...(await refresh(c.env, l, since)), since }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

app.openapi(createRoute({
  method: "get", path: "/api/lists/{id}/export.csv", summary: "A list's keywords as a CSV file, by volume",
  request: { params: Id },
  responses: { ...RESPONSES, 200: { description: "CSV file", content: { "text/csv": { schema: z.string() } } } },
}), async (c) => {
  const l = await getList(c.req.valid("param").id);
  if (!l) return c.json({ error: "No such list" }, 404);
  const file = (l.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "keywords").slice(0, 60);
  return c.body(toCsv(await allKeywords(l.id)), 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${file}.csv"`,
  });
});

// ── Site audits ────────────────────────────────────────────────────

const auditOut = (a: AuditRow) => ({ ...a, javascript: !!a.javascript, summary: parseJson(a.summary, null) });

app.openapi(createRoute({
  method: "get", path: "/api/projects/{id}/audits", summary: "A site's audits, newest first; the newest finished one with its issues",
  request: { params: Id, query: PageQuery }, responses: RESPONSES,
}), async (c) => {
  const p = await getProject(c.req.valid("param").id);
  if (!p) return c.json({ error: "No such project" }, 404);
  const { page: pg, limit, offset } = pageParams(c.req.valid("query"), { defaultLimit: 20 });
  const items = await query<AuditRow>(
    "SELECT id, project_id, task_id, status, max_pages, javascript, pages_crawled, score, NULL AS summary, error, started_at, finished_at FROM audits WHERE project_id = ? ORDER BY started_at DESC LIMIT ? OFFSET ?",
    [p.id, limit, offset],
  );
  const n = await get<{ n: number }>("SELECT COUNT(*) AS n FROM audits WHERE project_id = ?", [p.id]);
  const last = await get<AuditRow>("SELECT * FROM audits WHERE project_id = ? AND status = 'done' ORDER BY started_at DESC LIMIT 1", [p.id]);
  const s = await getSettings();
  return c.json({
    audits: items.map(auditOut), total: n?.n ?? 0, page: pg, limit,
    latest: last ? auditOut(last) : null,
    defaults: { max_pages: s.audit_max_pages, javascript: s.audit_javascript, estimate: auditCost(s.audit_max_pages, s.audit_javascript) },
  }, 200);
});

const AuditBody = z.object({
  max_pages: z.number().int().optional().openapi({ description: `Pages to crawl at most, up to ${MAX_PAGES}; defaults to the setting` }),
  javascript: z.boolean().optional().openapi({ description: "Render JavaScript (about ten times the price per page)" }),
  confirm: z.boolean().optional(),
});

app.openapi(createRoute({
  method: "post", path: "/api/projects/{id}/audits", summary: "Crawl a site now and check every page. Costs $0.00015 a page, $0.0015 with JavaScript",
  request: { params: Id, ...body(AuditBody) }, responses: RESPONSES,
}), async (c) => {
  if (!mayWrite(c)) return c.json(READ_ONLY, 403);
  try {
    const p = await getProject(c.req.valid("param").id);
    if (!p) return c.json({ error: "No such project" }, 404);
    const b = (await c.req.json().catch(() => ({}))) as z.infer<typeof AuditBody>;
    const s = await getSettings();
    const pages = Math.min(MAX_PAGES, Math.max(1, Math.round(num(b.max_pages) ?? s.audit_max_pages)));
    const js = typeof b.javascript === "boolean" ? b.javascript : s.audit_javascript;
    const stop = await guard(c, auditCost(pages, js), b.confirm);
    if (stop) return stop;
    const a = await startAudit(c.env, p, pages, js);
    await stepSoon(c.env, originOf(c)).catch(() => undefined);
    return c.json({ audit: auditOut(a), estimate: auditCost(pages, js) }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

app.openapi(createRoute({ method: "get", path: "/api/audits/{id}", summary: "One audit with its summary and issues", request: { params: Id }, responses: RESPONSES }), async (c) => {
  const a = await get<AuditRow>("SELECT * FROM audits WHERE id = ?", [c.req.valid("param").id]);
  if (!a) return c.json({ error: "No such audit" }, 404);
  return c.json({ audit: auditOut(a), project: await getProject(a.project_id) }, 200);
});

app.openapi(createRoute({
  method: "get", path: "/api/audits/{id}/list/{list}",
  summary: "The pages or links behind one issue of a finished audit: an issue check (no_h1_tag, …) or pages, broken-links, outgoing-links, non-indexable, duplicate-titles, duplicate-descriptions. Free",
  request: { params: z.object({ id: z.string(), list: z.string() }), query: PageQuery }, responses: RESPONSES,
}), async (c) => {
  try {
    const { id, list } = c.req.valid("param");
    const a = await get<AuditRow>("SELECT * FROM audits WHERE id = ?", [id]);
    if (!a) return c.json({ error: "No such audit" }, 404);
    if (!isList(list)) return c.json({ error: `No list called ${list}` }, 404);
    if (a.status !== "done") return c.json({ error: "This audit has not finished" }, 409);
    const { page: pg, limit, offset } = pageParams(c.req.valid("query"), { defaultLimit: 50 });
    const got = await auditList(c.env, a, list, offset, limit);
    return c.json({ list, label: listLabel(list), ...got, page: pg, limit }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

// ── Background steps ───────────────────────────────────────────────

// The platform queue's target: a signed delivery on a declared public route.
app.post("/api/run", async (c) => {
  const raw = await c.req.text();
  const signed = await verifyDelivery(raw, {
    signature: c.req.header("X-Queue-Signature") ?? null,
    timestamp: c.req.header("X-Queue-Timestamp") ?? null,
    keyId: c.req.header("X-Queue-Key-Id") ?? null,
  }).catch(() => false);
  if (!signed && !mayWrite(c)) return c.json({ error: "Sign in to run it." }, 403);
  try {
    const next = await stepAndBook(c.env, originOf(c));
    return c.json({ next: next?.toISOString() ?? null }, 200);
  } catch (err) {
    return fail(c, err);
  }
});

// ── Home page widgets ──────────────────────────────────────────────

widgets(app, async () => {
  const s = await getSettings();
  const [p] = await listProjects();
  if (!p) return [];
  const series = (await overviewSeries(p.domain, s, 12)).map((x) => ({ x: x.fetched_at.slice(0, 10), y: (x.summary as Summary)?.organic?.traffic ?? 0 }));
  const b = await buckets(p.id);
  const out: Widget[] = [];
  if (series.length) out.push({ key: "organic-traffic", kind: "series", title: `Organic traffic · ${p.domain}`.slice(0, 80), points: series, at: "/", icon: "globe", color: "blue" });
  if (b.total) {
    out.push({
      key: "rankings", kind: "breakdown", title: `Tracked keywords · ${p.domain}`.slice(0, 80), at: `/ranks?project=${p.id}`, icon: "target", color: "green",
      items: [{ label: "Top 3", value: b["1-3"] }, { label: "4 to 10", value: b["4-10"] }, { label: "11 to 20", value: b["11-20"] }, { label: "21 and below", value: b["21+"] }, { label: "Not ranking", value: b.none }],
    });
  }
  return out;
});

export default app;
