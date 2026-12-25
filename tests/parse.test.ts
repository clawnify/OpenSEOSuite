// The parsers against small answers shaped like DataForSEO's (field paths
// checked against live answers). The values are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clusters, domainList, keywordRow, latestSerp, mergeBatch, mergeGap, gapKeywords, parseAuditSummary, parseLinkIntersect,
  parseRankedKeywords, parseSerp, positionOf, resultTarget, siteStructure, parseTopPages,
} from "../src/server/parse.ts";
import { PRICE, trackCost } from "../src/shared/price.ts";

const kw = (keyword: string, volume: number, core?: string) => ({
  keyword_data: {
    keyword,
    keyword_info: { search_volume: volume, cpc: 1.234, competition_level: "LOW", search_volume_trend: { yearly: 20 } },
    keyword_properties: { keyword_difficulty: 12, core_keyword: core ?? null },
    search_intent_info: { main_intent: "commercial", foreign_intent: ["informational"] },
    avg_backlinks_info: { referring_main_domains: 8.6 },
  },
});

test("a keyword row keeps missing numbers as null, never zero", () => {
  const row = keywordRow({ keyword_data: { keyword: "crm", keyword_info: {} } });
  assert.equal(row?.volume, null);
  assert.equal(row?.kd, null);
  assert.equal(row?.cluster, "crm");
  assert.equal(keywordRow({}), null);
});

test("a keyword row reads volume, difficulty, intent and cluster", () => {
  const row = keywordRow(kw("best crm for plumbers", 320, "crm for plumbers"))!;
  assert.deepEqual(
    { volume: row.volume, kd: row.kd, cpc: row.cpc, intent: row.intent, cluster: row.cluster, words: row.words, ref: row.ref_domains },
    { volume: 320, kd: 12, cpc: 1.23, intent: "commercial", cluster: "crm for plumbers", words: 4, ref: 9 },
  );
});

test("a keyword row keeps the last 12 months of searches, oldest first", () => {
  // DataForSEO lists the newest month first; 14 months here, so the two oldest drop.
  const monthly = Array.from({ length: 14 }, (_, i) => ({ year: i >= 12 ? 2025 : 2026, month: ((11 - i + 12) % 12) + 1, search_volume: 100 + i }));
  const row = keywordRow({ keyword: "crm", keyword_info: { monthly_searches: monthly } })!;
  assert.equal(row.months.length, 12);
  assert.equal(row.months[11], 100);
  assert.equal(row.months[0], 111);
  assert.deepEqual(keywordRow({ keyword: "crm", keyword_info: {} })!.months, []);
});

test("clusters add up volume per core keyword", () => {
  const rows = [kw("a b", 100, "a"), kw("a c", 50, "a"), kw("d", 10)].map((x) => keywordRow(x)!);
  const c = clusters(rows);
  assert.equal(c[0].name, "a");
  assert.equal(c[0].keywords, 2);
  assert.equal(c[0].volume, 150);
});

test("ranked keywords take the group position and the new flag", () => {
  const [row] = parseRankedKeywords({
    items: [{
      ...kw("seo api", 210),
      ranked_serp_element: {
        serp_item: { rank_group: 3, url: "https://example.com/api", etv: 12.345, rank_changes: { is_new: true, previous_rank_absolute: null } },
        serp_item_types: ["organic", "people_also_ask"],
      },
    }],
  });
  assert.equal(row.position, 3);
  assert.equal(row.change, "new");
  assert.equal(row.traffic, 12.3);
  assert.deepEqual(row.features, ["organic", "people_also_ask"]);
});

test("Google's goto links are traced to the site through the breadcrumb", () => {
  const plain = resultTarget({ url: "https://www.example.com/a", domain: "www.example.com" });
  assert.deepEqual(plain, { domain: "example.com", url: "https://www.example.com/a" });
  const goto = resultTarget({ url: "https://google.com/goto?url=abc", domain: "google.com", breadcrumb: "https://bloggerjet.com › ahrefs-alternat" });
  assert.deepEqual(goto, { domain: "bloggerjet.com", url: "https://bloggerjet.com" });
  assert.equal(resultTarget({ url: "https://www.google.com/goto?url=abc", domain: "google.com" }), null);
});

test("a results page lists organic results in order and finds a site on it", () => {
  const serp = parseSerp({
    datetime: "2026-12-19 10:00:00 +00:00",
    item_types: ["ai_overview", "organic"],
    items: [
      { type: "ai_overview", rank_group: 1 },
      { type: "organic", rank_group: 1, url: "https://rival.com/x", domain: "rival.com", title: "Rival" },
      { type: "organic", rank_group: 2, url: "https://google.com/goto?url=1", domain: "google.com", breadcrumb: "https://www.mysite.com › blog" },
    ],
  });
  assert.deepEqual(serp.rows.map((r) => r.domain), ["rival.com", "mysite.com"]);
  assert.deepEqual(positionOf(serp, "mysite.com"), { position: 2, url: "https://www.mysite.com" });
  assert.deepEqual(positionOf(serp, "absent.com"), { position: null, url: null });
});

test("the newest saved results page is the one shown", () => {
  const page = (when: string, domain: string) => ({ datetime: when, items: [{ type: "organic", rank_group: 1, url: `https://${domain}/`, domain }] });
  const latest = latestSerp({ items: [page("2026-10-01 00:00:00 +00:00", "old.com"), page("2026-11-19 00:00:00 +00:00", "new.com")] });
  assert.equal(latest?.rows[0].domain, "new.com");
  assert.equal(latestSerp({ items: [] }), null);
});

test("content gap counts how many competitors rank for each keyword", () => {
  const answer = (rows: [string, number, number][]) => ({ items: rows.map(([k, v, p]) => ({ ...kw(k, v), first_domain_serp_element: { rank_group: p } })) });
  const gap = mergeGap({
    "a.com": gapKeywords(answer([["shared", 100, 4], ["only a", 900, 2]])),
    "b.com": gapKeywords(answer([["shared", 100, 7]])),
  });
  assert.equal(gap[0].keyword, "shared");
  assert.equal(gap[0].competitors, 2);
  assert.deepEqual(gap[0].positions, { "a.com": 4, "b.com": 7 });
  assert.deepEqual(gap[1].positions, { "a.com": 2, "b.com": null });
});

test("link intersect lists each linking site with its links per competitor", () => {
  const rows = parseLinkIntersect({
    items: [{ domain_intersection: { "1": { target: "blog.net", rank: 300, backlinks: 4 }, "2": { target: "blog.net", rank: 300, backlinks: 1 } } }],
  }, ["a.com", "b.com"]);
  assert.equal(rows[0].domain, "blog.net");
  assert.deepEqual(rows[0].links, { "a.com": 4, "b.com": 1 });
  assert.equal(rows[0].competitors, 2);
});

test("site structure groups top pages by their first folder", () => {
  const pages = parseTopPages({
    items: [
      { page_address: "https://x.com/blog/a", metrics: { organic: { etv: 10, count: 3 } } },
      { page_address: "https://x.com/blog/b", metrics: { organic: { etv: 5, count: 2 } } },
      { page_address: "https://x.com/", metrics: { organic: { etv: 1, count: 1 } } },
    ],
  });
  const s = siteStructure(pages);
  assert.equal(s[0].folder, "/blog/");
  assert.equal(s[0].pages, 2);
  assert.equal(s[0].traffic, 15);
});

test("a pasted domain list is cleaned, deduplicated and capped", () => {
  assert.deepEqual(domainList("https://www.A.com/page, b.com\nb.com;not-a-domain c.org"), ["a.com", "b.com", "c.org"]);
  assert.equal(domainList(Array.from({ length: 1200 }, (_, i) => `d${i}.com`).join("\n")).length, 1000);
});

test("batch rows keep a domain DataForSEO knows nothing about, with nulls", () => {
  const rows = mergeBatch(["a.com", "new.com"], { items: [{ target: "a.com", metrics: { organic: { etv: 1200.4, count: 50 }, paid: { count: 0 } } }] }, { items: [{ target: "a.com", rank: 400 }] }, { items: [] });
  assert.deepEqual(rows[0], { domain: "a.com", rank: 400, referring_domains: null, keywords: 50, traffic: 1200, paid_keywords: 0 });
  assert.equal(rows[1].traffic, null);
});

test("an audit lists only the problems found, errors first", () => {
  const s = parseAuditSummary({
    crawl_status: { pages_crawled: 15 },
    crawl_stop_reason: "limit_exceeded",
    page_metrics: { onpage_score: 95.34, broken_links: 0, checks: { no_title: 2, title_too_short: 1, no_image_alt: 15, is_https: 15 } },
    domain_info: { total_pages: 15, checks: { sitemap: true, ssl: true }, ssl_info: { valid_certificate: true } },
  });
  assert.deepEqual(s.issues.map((i) => i.check), ["no_title", "title_too_short", "no_image_alt"]);
  assert.equal(s.score, 95.3);
  assert.deepEqual(s.site, { sitemap: true, ssl: true });
});

test("costs follow DataForSEO's price list", () => {
  assert.equal(PRICE.serpQueued(10), 0.0006);
  assert.equal(PRICE.serpQueued(20), 0.0012);
  assert.ok(Math.abs(PRICE.crawl(500, false) - 0.075) < 1e-9);
  // 200 keywords: one volume lookup plus a first check each.
  assert.ok(Math.abs(trackCost(200, 10) - (0.012 + 200 * 0.00012 + 200 * 0.0006)) < 1e-9);
  // 701 keywords need two lookup requests.
  assert.ok(Math.abs(trackCost(701, 10) - (2 * 0.012 + 701 * 0.00012 + 701 * 0.0006)) < 1e-9);
  assert.equal(trackCost(0, 10), 0);
});
