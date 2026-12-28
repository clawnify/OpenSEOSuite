// DataForSEO answers, turned into the rows the app shows. Pure functions: no
// I/O, so tests run them against answers shaped like the real ones.
//
// Field paths were checked against live answers on 2026-12-19. A missing
// number stays null: the app shows a dash rather than a guessed zero.

import { bareDomain, onDomain } from "./store.js";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const round = (v: number | null, digits = 0) => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const sum = (...vs: unknown[]) => {
  const ns = vs.map(num).filter((n): n is number => n !== null);
  return ns.length ? ns.reduce((a, b) => a + b, 0) : null;
};

// ── Organic and paid metrics (Labs) ────────────────────────────────

export interface OrganicMetrics {
  keywords: number | null;
  traffic: number | null;
  /** What the traffic would cost as ads, in US dollars a month. */
  value: number | null;
  top3: number | null;
  top10: number | null;
  /** Keywords by position band: 1–3, 4–10, 11–20, 21–50, 51–100. */
  bands: { "1-3": number | null; "4-10": number | null; "11-20": number | null; "21-50": number | null; "51-100": number | null };
  new: number | null;
  up: number | null;
  down: number | null;
  lost: number | null;
}

export function organicMetrics(m: unknown): OrganicMetrics {
  const o = obj(m);
  const top3 = sum(o.pos_1, o.pos_2_3);
  return {
    keywords: num(o.count),
    traffic: round(num(o.etv)),
    value: round(num(o.estimated_paid_traffic_cost)),
    top3,
    top10: sum(o.pos_1, o.pos_2_3, o.pos_4_10),
    bands: {
      "1-3": top3,
      "4-10": num(o.pos_4_10),
      "11-20": num(o.pos_11_20),
      "21-50": sum(o.pos_21_30, o.pos_31_40, o.pos_41_50),
      "51-100": sum(o.pos_51_60, o.pos_61_70, o.pos_71_80, o.pos_81_90, o.pos_91_100),
    },
    new: num(o.is_new),
    up: num(o.is_up),
    down: num(o.is_down),
    lost: num(o.is_lost),
  };
}

/** domain_rank_overview: the domain's organic and paid totals in one market. */
export function parseRankOverview(result: unknown): { organic: OrganicMetrics; paid: { keywords: number | null; traffic: number | null } } | null {
  const item = obj(arr(obj(result).items)[0]);
  const metrics = obj(item.metrics);
  if (!Object.keys(metrics).length) return null;
  const paid = obj(metrics.paid);
  return { organic: organicMetrics(metrics.organic), paid: { keywords: num(paid.count), traffic: round(num(paid.etv)) } };
}

export interface MonthRow {
  month: string;
  keywords: number | null;
  traffic: number | null;
  value: number | null;
  top3: number | null;
  top10: number | null;
}

/** historical_rank_overview: one row per month, oldest first. */
export function parseRankHistory(result: unknown): MonthRow[] {
  return arr(obj(result).items)
    .map((raw) => {
      const it = obj(raw);
      const year = num(it.year);
      const month = num(it.month);
      if (year === null || month === null) return null;
      const o = organicMetrics(obj(it.metrics).organic);
      return { month: `${year}-${String(month).padStart(2, "0")}`, keywords: o.keywords, traffic: o.traffic, value: o.value, top3: o.top3, top10: o.top10 };
    })
    .filter((r): r is MonthRow => r !== null)
    .sort((a, b) => a.month.localeCompare(b.month));
}

export interface LinkDay {
  date: string;
  referring_domains: number | null;
  backlinks: number | null;
  rank: number | null;
}

/**
 * Backlink counts by day. DataForSEO answers 0 for a day it has no data for,
 * so a day where every count is 0 is a gap, not a site that lost every link.
 */
export function parseLinkHistory(result: unknown): LinkDay[] {
  return arr(obj(result).items)
    .map((raw) => {
      const it = obj(raw);
      const date = text(it.date)?.slice(0, 10);
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
      const rd = num(it.referring_domains);
      const bl = num(it.backlinks);
      const rank = num(it.rank);
      const empty = !rd && !bl && !rank;
      return { date, referring_domains: empty ? null : rd, backlinks: empty ? null : bl, rank: empty ? null : rank };
    })
    .filter((r): r is LinkDay => r !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ── Keywords ───────────────────────────────────────────────────────

export interface KeywordRow {
  keyword: string;
  volume: number | null;
  kd: number | null;
  cpc: number | null;
  competition: string | null;
  intent: string | null;
  /** Other intents the results also serve. */
  intents: string[];
  /** DataForSEO's parent keyword for this one: keywords sharing it form a cluster. */
  cluster: string;
  /** Search volume change over the last year, in percent. */
  trend: number | null;
  /** The last 12 months of searches, oldest first, for the micro chart beside the change. */
  months: (number | null)[];
  /** Average referring domains of the pages ranking on the first page. */
  ref_domains: number | null;
  words: number;
}

/**
 * The keyword fields shared by every Labs keyword answer. Accepts an item that
 * is the keyword (keyword_overview, keyword_ideas, keyword_suggestions) or one
 * that wraps it in keyword_data (related_keywords, ranked_keywords, domain_intersection).
 */
export function keywordRow(raw: unknown): KeywordRow | null {
  const outer = obj(raw);
  const k = Object.keys(obj(outer.keyword_data)).length ? obj(outer.keyword_data) : outer;
  const keyword = text(k.keyword);
  if (!keyword) return null;
  const info = obj(k.keyword_info);
  const props = obj(k.keyword_properties);
  const intent = obj(k.search_intent_info);
  const backlinks = obj(k.avg_backlinks_info);
  return {
    keyword,
    volume: num(info.search_volume),
    kd: num(props.keyword_difficulty),
    cpc: round(num(info.cpc), 2),
    competition: text(info.competition_level),
    intent: text(intent.main_intent),
    intents: arr(intent.foreign_intent).filter((x): x is string => typeof x === "string"),
    cluster: text(props.core_keyword) ?? keyword,
    trend: num(obj(info.search_volume_trend).yearly),
    months: monthlySearches(info).slice(-12).map((m) => m.volume),
    ref_domains: round(num(backlinks.referring_main_domains) ?? num(backlinks.referring_domains)),
    words: keyword.trim().split(/\s+/).length,
  };
}

/** keyword_info.monthly_searches as { month: "2026-11", volume }, oldest first. */
function monthlySearches(info: Record<string, unknown>): { month: string; volume: number | null }[] {
  return arr(info.monthly_searches)
    .map((m) => {
      const o = obj(m);
      const y = num(o.year);
      const mo = num(o.month);
      return y === null || mo === null ? null : { month: `${y}-${String(mo).padStart(2, "0")}`, volume: num(o.search_volume) };
    })
    .filter((m): m is { month: string; volume: number | null } => m !== null)
    .sort((a, b) => a.month.localeCompare(b.month));
}

export interface KeywordDetail extends KeywordRow {
  /** Monthly searches, oldest first: { month: "2026-11", volume }. */
  monthly: { month: string; volume: number | null }[];
  serp_features: string[];
}

export function keywordDetail(raw: unknown): KeywordDetail | null {
  const row = keywordRow(raw);
  if (!row) return null;
  const outer = obj(raw);
  const k = Object.keys(obj(outer.keyword_data)).length ? obj(outer.keyword_data) : outer;
  const monthly = monthlySearches(obj(k.keyword_info)).slice(-24);
  const features = arr(obj(k.serp_info).serp_item_types).filter((x): x is string => typeof x === "string");
  return { ...row, monthly, serp_features: features };
}

/** Rows of a keyword list answer (ideas, suggestions, related, overview). */
export function parseKeywordList(result: unknown): KeywordRow[] {
  const seen = new Set<string>();
  const rows: KeywordRow[] = [];
  for (const it of arr(obj(result).items)) {
    const r = keywordRow(it);
    if (!r || seen.has(r.keyword)) continue;
    seen.add(r.keyword);
    rows.push(r);
  }
  return rows;
}

export interface Cluster {
  name: string;
  keywords: number;
  volume: number;
  kd: number | null;
}

/** Keywords grouped by DataForSEO's parent keyword, biggest total volume first. */
export function clusters(rows: KeywordRow[]): Cluster[] {
  const by = new Map<string, KeywordRow[]>();
  for (const r of rows) by.set(r.cluster, [...(by.get(r.cluster) ?? []), r]);
  return [...by.entries()]
    .map(([name, rs]) => {
      const kds = rs.map((r) => r.kd).filter((n): n is number => n !== null);
      return {
        name,
        keywords: rs.length,
        volume: rs.reduce((a, r) => a + (r.volume ?? 0), 0),
        kd: kds.length ? Math.round(kds.reduce((a, b) => a + b, 0) / kds.length) : null,
      };
    })
    .sort((a, b) => b.volume - a.volume || b.keywords - a.keywords);
}

const QUESTION = /^(who|what|when|where|why|how|which|is|are|can|does|do|should|will|was|did)\b/i;
export const isQuestion = (keyword: string) => QUESTION.test(keyword.trim()) || keyword.trim().endsWith("?");

// ── A domain's organic keywords and pages ──────────────────────────

export interface RankedRow extends KeywordRow {
  position: number | null;
  previous: number | null;
  change: "new" | "up" | "down" | null;
  url: string | null;
  traffic: number | null;
  value: number | null;
  features: string[];
}

/** ranked_keywords: the keywords a domain ranks for, with its position and URL. */
export function parseRankedKeywords(result: unknown): RankedRow[] {
  return arr(obj(result).items)
    .map((it) => {
      const base = keywordRow(it);
      if (!base) return null;
      const el = obj(obj(it).ranked_serp_element);
      const serp = obj(el.serp_item);
      const changes = obj(serp.rank_changes);
      const change = changes.is_new === true ? "new" : changes.is_up === true ? "up" : changes.is_down === true ? "down" : null;
      return {
        ...base,
        position: num(serp.rank_group),
        previous: num(changes.previous_rank_absolute),
        change,
        url: text(serp.url),
        traffic: round(num(serp.etv), 1),
        value: round(num(serp.estimated_paid_traffic_cost), 2),
        features: arr(el.serp_item_types).filter((x): x is string => typeof x === "string"),
      } satisfies RankedRow;
    })
    .filter((r): r is RankedRow => r !== null);
}

export interface PageRow {
  url: string;
  path: string;
  traffic: number | null;
  keywords: number | null;
  top3: number | null;
  value: number | null;
}

export function pathOf(url: string): string {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return url;
  }
}

/** relevant_pages: a domain's pages by organic traffic. */
export function parseTopPages(result: unknown): PageRow[] {
  return arr(obj(result).items)
    .map((raw) => {
      const it = obj(raw);
      const url = text(it.page_address);
      if (!url) return null;
      const o = organicMetrics(obj(it.metrics).organic);
      return { url, path: pathOf(url), traffic: o.traffic, keywords: o.keywords, top3: o.top3, value: o.value };
    })
    .filter((r): r is PageRow => r !== null);
}

export interface FolderRow {
  folder: string;
  pages: number;
  traffic: number;
  keywords: number;
}

/** Top pages grouped by their first path folder: the site's structure by traffic. */
export function siteStructure(pages: PageRow[]): FolderRow[] {
  const by = new Map<string, FolderRow>();
  for (const p of pages) {
    const first = p.path.split("/").filter(Boolean)[0];
    const folder = first && p.path.split("/").filter(Boolean).length > 1 ? `/${first}/` : "/";
    const f = by.get(folder) ?? { folder, pages: 0, traffic: 0, keywords: 0 };
    f.pages += 1;
    f.traffic += p.traffic ?? 0;
    f.keywords += p.keywords ?? 0;
    by.set(folder, f);
  }
  return [...by.values()].map((f) => ({ ...f, traffic: Math.round(f.traffic) })).sort((a, b) => b.traffic - a.traffic);
}

export interface CompetitorRow {
  domain: string;
  /** Keywords both domains rank for. */
  common: number | null;
  avg_position: number | null;
  keywords: number | null;
  traffic: number | null;
}

/** competitors_domain: domains ranking for the same keywords. The target itself is left out. */
export function parseCompetitors(result: unknown, target: string): CompetitorRow[] {
  return arr(obj(result).items)
    .map((raw) => {
      const it = obj(raw);
      const domain = text(it.domain);
      if (!domain || onDomain(domain, target) || bareDomain(domain) === bareDomain(target)) return null;
      const full = organicMetrics(obj(it.full_domain_metrics).organic);
      return { domain, common: num(it.intersections), avg_position: round(num(it.avg_position), 1), keywords: full.keywords, traffic: full.traffic };
    })
    .filter((r): r is CompetitorRow => r !== null);
}

export interface GapRow extends KeywordRow {
  /** The competitor's position for this keyword, by competitor domain. */
  positions: Record<string, number | null>;
  /** How many of the competitors rank for it. */
  competitors: number;
}

/** domain_intersection with intersections false: keywords target1 ranks for and target2 does not. */
export function gapKeywords(result: unknown): { row: KeywordRow; position: number | null }[] {
  return arr(obj(result).items)
    .map((it) => {
      const row = keywordRow(it);
      if (!row) return null;
      const el = obj(obj(it).first_domain_serp_element);
      return { row, position: num(el.rank_group) };
    })
    .filter((r): r is { row: KeywordRow; position: number | null } => r !== null);
}

/** Merges each competitor's gap keywords: most competitors first, then by volume. */
export function mergeGap(byCompetitor: Record<string, { row: KeywordRow; position: number | null }[]>): GapRow[] {
  const merged = new Map<string, GapRow>();
  const names = Object.keys(byCompetitor);
  for (const comp of names) {
    for (const { row, position } of byCompetitor[comp]) {
      const g = merged.get(row.keyword) ?? { ...row, positions: Object.fromEntries(names.map((n) => [n, null])), competitors: 0 };
      if (g.positions[comp] === null) g.competitors += 1;
      g.positions[comp] = position;
      merged.set(row.keyword, g);
    }
  }
  return [...merged.values()].sort((a, b) => b.competitors - a.competitors || (b.volume ?? 0) - (a.volume ?? 0));
}

// ── Backlinks ──────────────────────────────────────────────────────

export interface BacklinkSummary {
  /** DataForSEO's own 0–1000 authority score, not another tool's rating. */
  rank: number | null;
  backlinks: number | null;
  referring_domains: number | null;
  referring_domains_nofollow: number | null;
  referring_ips: number | null;
  broken_backlinks: number | null;
  broken_pages: number | null;
  spam_score: number | null;
  first_seen: string | null;
}

export function parseBacklinkSummary(result: unknown): BacklinkSummary | null {
  const r = obj(result);
  if (!Object.keys(r).length) return null;
  return {
    rank: num(r.rank),
    backlinks: num(r.backlinks),
    referring_domains: num(r.referring_main_domains) ?? num(r.referring_domains),
    referring_domains_nofollow: num(r.referring_main_domains_nofollow) ?? num(r.referring_domains_nofollow),
    referring_ips: num(r.referring_ips),
    broken_backlinks: num(r.broken_backlinks),
    broken_pages: num(r.broken_pages),
    spam_score: num(r.backlinks_spam_score),
    first_seen: text(r.first_seen),
  };
}

export interface BacklinkRow {
  from_url: string;
  from_domain: string | null;
  from_title: string | null;
  domain_rank: number | null;
  page_rank: number | null;
  anchor: string | null;
  to_url: string | null;
  /** The status the linked page answers with: 404 on a broken backlink. */
  to_status: number | null;
  dofollow: boolean;
  type: string | null;
  first_seen: string | null;
  last_seen: string | null;
  spam_score: number | null;
}

export function parseBacklinks(result: unknown): BacklinkRow[] {
  return arr(obj(result).items)
    .map((raw) => {
      const it = obj(raw);
      const from = text(it.url_from);
      if (!from) return null;
      return {
        from_url: from,
        from_domain: text(it.domain_from),
        from_title: text(it.page_from_title),
        domain_rank: num(it.domain_from_rank),
        page_rank: num(it.page_from_rank),
        anchor: text(it.anchor) ?? text(it.alt),
        to_url: text(it.url_to),
        to_status: num(it.url_to_status_code),
        dofollow: it.dofollow === true,
        type: text(it.item_type),
        first_seen: text(it.first_seen),
        last_seen: text(it.last_seen),
        spam_score: num(it.backlink_spam_score),
      };
    })
    .filter((r): r is BacklinkRow => r !== null);
}

export interface RefDomainRow {
  domain: string;
  rank: number | null;
  backlinks: number | null;
  /** Linking pages that pass authority (not nofollow). */
  dofollow_pages: number | null;
  first_seen: string | null;
  spam_score: number | null;
}

export function parseReferringDomains(result: unknown): RefDomainRow[] {
  return arr(obj(result).items)
    .map((raw) => {
      const it = obj(raw);
      const domain = text(it.domain);
      if (!domain) return null;
      const pages = num(it.referring_pages);
      const nofollow = num(it.referring_pages_nofollow);
      return {
        domain,
        rank: num(it.rank),
        backlinks: num(it.backlinks),
        dofollow_pages: pages === null ? null : pages - (nofollow ?? 0),
        first_seen: text(it.first_seen),
        spam_score: num(it.backlinks_spam_score),
      };
    })
    .filter((r): r is RefDomainRow => r !== null);
}

export interface AnchorRow {
  anchor: string;
  referring_domains: number | null;
  backlinks: number | null;
  dofollow_domains: number | null;
  first_seen: string | null;
}

export function parseAnchors(result: unknown): AnchorRow[] {
  return arr(obj(result).items)
    .map((raw) => {
      const it = obj(raw);
      const anchor = typeof it.anchor === "string" ? it.anchor : null;
      if (anchor === null) return null;
      const rd = num(it.referring_main_domains) ?? num(it.referring_domains);
      const nf = num(it.referring_main_domains_nofollow) ?? num(it.referring_domains_nofollow);
      return { anchor: anchor.trim() || "(empty anchor)", referring_domains: rd, backlinks: num(it.backlinks), dofollow_domains: rd === null ? null : rd - (nf ?? 0), first_seen: text(it.first_seen) };
    })
    .filter((r): r is AnchorRow => r !== null);
}

export interface IntersectRow {
  domain: string;
  rank: number | null;
  /** Backlinks from this domain to each competitor, by competitor. */
  links: Record<string, number | null>;
  competitors: number;
}

/** backlinks/domain_intersection: domains linking to the competitors (keyed "1", "2", … in request order). */
export function parseLinkIntersect(result: unknown, competitors: string[]): IntersectRow[] {
  const rows: IntersectRow[] = [];
  for (const raw of arr(obj(result).items)) {
    const di = obj(obj(raw).domain_intersection);
    const links: Record<string, number | null> = {};
    let domain: string | null = null;
    let rank: number | null = null;
    for (const [i, c] of competitors.entries()) {
      const e = obj(di[String(i + 1)]);
      domain = domain ?? text(e.target);
      const r = num(e.rank);
      if (r !== null) rank = Math.max(rank ?? 0, r);
      links[c] = num(e.backlinks);
    }
    if (domain) rows.push({ domain, rank, links, competitors: Object.values(links).filter((n) => n !== null && n > 0).length });
  }
  return rows.sort((a, b) => b.competitors - a.competitors || (b.rank ?? 0) - (a.rank ?? 0));
}

// ── Google results ─────────────────────────────────────────────────

export interface SerpRow {
  position: number;
  domain: string;
  url: string;
  title: string | null;
}

export interface Serp {
  rows: SerpRow[];
  features: string[];
  checked_at: string | null;
}

const GOTO = /^https?:\/\/(www\.)?google\.[a-z.]+\/goto\b/i;

/**
 * Where an organic result really leads. Google now links some results through
 * an opaque google.com/goto redirect; DataForSEO resolves those only when asked
 * (which can take over a minute on a live request), and the breadcrumb Google
 * shows under the title still names the site, so the site comes from there.
 */
export function resultTarget(it: Obj): { domain: string; url: string } | null {
  const url = text(it.url);
  if (url && !GOTO.test(url)) return { domain: bareDomain(text(it.domain) ?? url), url };
  const crumb = text(it.breadcrumb)?.split("›")[0].trim();
  if (!crumb) return null;
  try {
    const u = new URL(crumb.startsWith("http") ? crumb : `https://${crumb}`);
    return { domain: bareDomain(u.hostname), url: u.origin };
  } catch {
    return null;
  }
}

/** An advanced Google organic result page: the organic results in order, and the features shown. */
export function parseSerp(result: unknown): Serp {
  const r = obj(result);
  const rows = arr(r.items)
    .map(obj)
    .filter((it) => it.type === "organic")
    .map((it) => ({ position: num(it.rank_group) ?? 0, ...(resultTarget(it) ?? { domain: "", url: "" }), title: text(it.title) }))
    .filter((x) => x.position > 0 && x.url);
  const features = arr(r.item_types).filter((x): x is string => typeof x === "string" && x !== "organic");
  return { rows, features, checked_at: text(r.datetime) };
}

/** Where a domain ranks on a result page: its first organic result, or null when it is not there. */
export function positionOf(serp: Serp, domain: string): { position: number | null; url: string | null } {
  const hit = serp.rows.find((r) => onDomain(r.domain, domain));
  return hit ? { position: hit.position, url: hit.url } : { position: null, url: null };
}

/** The newest of the result pages a historical_serps answer holds, or null when it holds none. */
export function latestSerp(result: unknown): Serp | null {
  const snaps = arr(obj(result).items).map(obj).sort((a, b) => String(b.datetime ?? "").localeCompare(String(a.datetime ?? "")));
  return snaps.length ? parseSerp(snaps[0]) : null;
}

export interface SerpHistory {
  /** One date per saved result page, oldest first. */
  dates: string[];
  /** Each domain seen in the top 10, with its position on each date (null when absent). */
  rows: { domain: string; url: string | null; positions: (number | null)[]; best: number | null }[];
}

/** historical_serps: result pages as Google showed them on past dates, as position histories per domain. */
export function parseSerpHistory(result: unknown, top = 10): SerpHistory {
  const snaps = arr(obj(result).items)
    .map((s) => ({ date: (text(obj(s).datetime) ?? "").slice(0, 10), serp: parseSerp(s) }))
    .filter((s) => s.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const dates = snaps.map((s) => s.date);
  const by = new Map<string, { domain: string; url: string | null; positions: (number | null)[]; best: number | null }>();
  snaps.forEach((s, i) => {
    for (const r of s.serp.rows.filter((x) => x.position <= top)) {
      const row = by.get(r.domain) ?? { domain: r.domain, url: null, positions: dates.map(() => null), best: null };
      if (row.positions[i] === null) row.positions[i] = r.position;
      row.url = r.url;
      row.best = row.best === null ? r.position : Math.min(row.best, r.position);
      by.set(r.domain, row);
    }
  });
  const latest = dates.length - 1;
  return {
    dates,
    rows: [...by.values()].sort((a, b) => (a.positions[latest] ?? 999) - (b.positions[latest] ?? 999) || (a.best ?? 999) - (b.best ?? 999)),
  };
}

// ── Batch analysis ─────────────────────────────────────────────────

export interface BatchRow {
  domain: string;
  rank: number | null;
  referring_domains: number | null;
  keywords: number | null;
  traffic: number | null;
  paid_keywords: number | null;
}

/** Joins the bulk answers (traffic, rank, referring domains) into one row per domain, in the order asked. */
export function mergeBatch(domains: string[], traffic: unknown, ranks: unknown, refDomains: unknown): BatchRow[] {
  const byTarget = (result: unknown) => new Map(arr(obj(result).items).map((it) => [bareDomain(text(obj(it).target) ?? ""), obj(it)]));
  const t = byTarget(traffic);
  const r = byTarget(ranks);
  const d = byTarget(refDomains);
  return domains.map((domain) => {
    const m = obj(t.get(domain)?.metrics);
    return {
      domain,
      rank: num(r.get(domain)?.rank),
      referring_domains: num(d.get(domain)?.referring_main_domains) ?? num(d.get(domain)?.referring_domains),
      keywords: num(obj(m.organic).count),
      traffic: round(num(obj(m.organic).etv)),
      paid_keywords: num(obj(m.paid).count),
    };
  });
}

/** A pasted list of sites, one per line or comma-separated, as unique bare domains. */
export function domainList(input: string, max = 1000): string[] {
  const out: string[] = [];
  for (const part of input.split(/[\s,;]+/)) {
    const d = bareDomain(part);
    if (d && d.includes(".") && !out.includes(d)) out.push(d);
    if (out.length >= max) break;
  }
  return out;
}

// ── Site audit ─────────────────────────────────────────────────────

export type Severity = "error" | "warning" | "notice";

/** The On-Page checks that are problems, in plain words. Checks that count good pages (is_https, canonical) are left out. */
export const ISSUES: Record<string, { label: string; severity: Severity }> = {
  is_4xx_code: { label: "Pages answer with a 4xx error", severity: "error" },
  is_5xx_code: { label: "Pages answer with a 5xx error", severity: "error" },
  is_broken: { label: "Broken pages", severity: "error" },
  no_title: { label: "Missing title", severity: "error" },
  duplicate_title_tag: { label: "More than one title tag", severity: "error" },
  canonical_to_broken: { label: "Canonical points to a broken page", severity: "error" },
  recursive_canonical: { label: "Canonical loop", severity: "error" },
  redirect_chain: { label: "Redirect chains", severity: "error" },
  https_to_http_links: { label: "HTTPS pages link to HTTP pages", severity: "error" },
  is_http: { label: "Pages served over HTTP", severity: "error" },
  no_h1_tag: { label: "Missing H1", severity: "warning" },
  no_description: { label: "Missing meta description", severity: "warning" },
  title_too_long: { label: "Title too long", severity: "warning" },
  title_too_short: { label: "Title too short", severity: "warning" },
  canonical_to_redirect: { label: "Canonical points to a redirect", severity: "warning" },
  canonical_chain: { label: "Canonical chains", severity: "warning" },
  has_links_to_redirects: { label: "Links to redirects", severity: "warning" },
  has_meta_refresh_redirect: { label: "Meta refresh redirects", severity: "warning" },
  is_orphan_page: { label: "Orphan pages (no internal links in)", severity: "warning" },
  high_loading_time: { label: "Slow to load", severity: "warning" },
  high_waiting_time: { label: "Slow server response", severity: "warning" },
  large_page_size: { label: "Large pages", severity: "warning" },
  size_greater_than_3mb: { label: "Pages over 3 MB", severity: "warning" },
  low_content_rate: { label: "Little text compared to code", severity: "notice" },
  low_character_count: { label: "Thin content", severity: "warning" },
  duplicate_meta_tags: { label: "Duplicate meta tags", severity: "warning" },
  no_doctype: { label: "Missing doctype", severity: "warning" },
  no_encoding_meta_tag: { label: "Missing encoding meta tag", severity: "notice" },
  no_content_encoding: { label: "Not compressed", severity: "notice" },
  no_image_alt: { label: "Images without alt text", severity: "notice" },
  no_image_title: { label: "Images without a title", severity: "notice" },
  no_favicon: { label: "Missing favicon", severity: "notice" },
  has_render_blocking_resources: { label: "Render-blocking scripts or styles", severity: "notice" },
  deprecated_html_tags: { label: "Deprecated HTML tags", severity: "notice" },
  irrelevant_title: { label: "Title does not match the content", severity: "notice" },
  irrelevant_description: { label: "Description does not match the content", severity: "notice" },
  low_readability_rate: { label: "Hard to read", severity: "notice" },
  has_misspelling: { label: "Spelling mistakes", severity: "notice" },
  frame: { label: "Frames", severity: "notice" },
  flash: { label: "Flash content", severity: "notice" },
  lorem_ipsum: { label: "Placeholder text (lorem ipsum)", severity: "warning" },
  is_link_relation_conflict: { label: "Conflicting link relations", severity: "notice" },
  small_page_size: { label: "Very small pages", severity: "notice" },
};

export interface AuditIssue {
  check: string;
  label: string;
  severity: Severity;
  pages: number;
}

export interface AuditSummary {
  score: number | null;
  pages: number;
  crawled: number;
  stop_reason: string | null;
  issues: AuditIssue[];
  /** Site-wide checks (sitemap, robots.txt, ssl, http2, …) and whether each passed. */
  site: Record<string, boolean>;
  broken_links: number | null;
  broken_resources: number | null;
  duplicate_title: number | null;
  duplicate_description: number | null;
  duplicate_content: number | null;
  non_indexable: number | null;
  links_internal: number | null;
  links_external: number | null;
  server: string | null;
  cms: string | null;
  ssl_valid: boolean | null;
  ssl_expires: string | null;
}

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, notice: 2 };

export function parseAuditSummary(result: unknown): AuditSummary {
  const r = obj(result);
  const pm = obj(r.page_metrics);
  const di = obj(r.domain_info);
  const checks = obj(pm.checks);
  const issues = Object.entries(ISSUES)
    .map(([check, info]) => ({ check, ...info, pages: num(checks[check]) ?? 0 }))
    .filter((i) => i.pages > 0)
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.pages - a.pages);
  const site: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(obj(di.checks))) if (typeof v === "boolean") site[k] = v;
  const ssl = obj(di.ssl_info);
  return {
    score: round(num(pm.onpage_score), 1),
    pages: num(di.total_pages) ?? 0,
    crawled: num(obj(r.crawl_status).pages_crawled) ?? 0,
    stop_reason: text(r.crawl_stop_reason),
    issues,
    site,
    broken_links: num(pm.broken_links),
    broken_resources: num(pm.broken_resources),
    duplicate_title: num(pm.duplicate_title),
    duplicate_description: num(pm.duplicate_description),
    duplicate_content: num(pm.duplicate_content),
    non_indexable: num(pm.non_indexable),
    links_internal: num(pm.links_internal),
    links_external: num(pm.links_external),
    server: text(di.server),
    cms: text(di.cms),
    ssl_valid: typeof ssl.valid_certificate === "boolean" ? ssl.valid_certificate : null,
    ssl_expires: text(ssl.certificate_expiration_date),
  };
}

export interface CrawledPageRow {
  url: string;
  status: number | null;
  title: string | null;
  score: number | null;
  words: number | null;
  depth: number | null;
  load_ms: number | null;
}

export function parseCrawledPages(result: unknown): { total: number; rows: CrawledPageRow[] } {
  const r = obj(result);
  const rows = arr(r.items)
    .map((raw) => {
      const it = obj(raw);
      const url = text(it.url);
      if (!url) return null;
      const meta = obj(it.meta);
      return {
        url,
        status: num(it.status_code),
        title: text(meta.title),
        score: round(num(it.onpage_score), 1),
        words: num(obj(meta.content).plain_text_word_count),
        depth: num(it.click_depth),
        load_ms: num(obj(it.page_timing).duration_time),
      };
    })
    .filter((x): x is CrawledPageRow => x !== null);
  return { total: num(r.total_items_count) ?? rows.length, rows };
}

export interface LinkRow {
  from: string;
  to: string;
  text: string | null;
  dofollow: boolean;
  broken: boolean;
  status: number | null;
}

export function parseCrawledLinks(result: unknown): { total: number; rows: LinkRow[] } {
  const r = obj(result);
  const rows = arr(r.items)
    .map((raw) => {
      const it = obj(raw);
      const from = text(it.link_from);
      const to = text(it.link_to);
      if (!from || !to) return null;
      return { from, to, text: text(it.text), dofollow: it.dofollow === true, broken: it.is_broken === true, status: num(it.page_to_status_code) };
    })
    .filter((x): x is LinkRow => x !== null);
  return { total: num(r.total_items_count) ?? rows.length, rows };
}
