// The site chart's period, source and compare logic, the linking-sites parser,
// what the history requests cost, and daily readings against a real SQLite
// database with the app's schema.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { initDB } from "@clawnify/db";
import { addMonths, cleanView, DEFAULT_VIEW, draw, endOnReading, linkDrop, monthStart, nearest, periodToShow, pickSource, readingStep, windowOf, type PeriodId, type Point, type Source } from "../src/shared/trend.ts";
import { parseLinkHistory } from "../src/server/parse.ts";
import { daysOfLinks, monthsOfHistory } from "../src/server/reports.ts";
import { getSettings, run } from "../src/server/store.ts";
import { nextSnapshot } from "../src/server/steps.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-28T12:00:00Z");
const at = (iso: string) => Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso);

/** Monthly estimates from Oct 2020 to Dec 2026, rising by 10 a month from 100. */
const months: Source = {
  step: "month",
  points: Array.from({ length: 75 }, (_, i) => ({ t: addMonths(monthStart("2020-10"), i), v: 100 + 10 * i })),
};
/** Linking sites every day for the last two years, rising by 1 a day. */
const days: Source = {
  step: "day",
  points: Array.from({ length: 731 }, (_, i) => ({ t: at("2024-12-28") + i * DAY, v: 1000 + i })),
};
const weekly = (from: string, n: number): Source => ({ step: "reading", points: Array.from({ length: n }, (_, i) => ({ t: at(from) + i * 7 * DAY, v: 50 + i })) });

test("a month period starts on the first day of its first month", () => {
  assert.equal(new Date(windowOf("1y", NOW, null).start).toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(new Date(windowOf("6m", NOW, null).start).toISOString(), "2026-07-01T00:00:00.000Z");
  assert.equal(windowOf("90d", NOW, null).start, NOW - 90 * DAY);
  assert.equal(windowOf("all", NOW, at("2020-10-01")).start, at("2020-10-01"));
});

test("monthly estimates never draw a day period: 90 days hold three of them", () => {
  const w = windowOf("90d", NOW, null);
  assert.equal(months.points.filter((p) => p.t >= w.start && p.t <= w.end).length, 3);
  assert.equal(draw([months], w, "none"), null);
});

test("four weekly readings fill 30 days where the monthly estimate cannot", () => {
  const w = windowOf("30d", NOW, null);
  const d = draw([months, weekly("2026-12-01", 4)], w, "none");
  assert.equal(d?.step, "reading");
  assert.equal(d?.points.length, 4);
  assert.deepEqual(d?.against, { t: at("2026-12-01"), v: 50, compared: false });
  // Three readings are not a line.
  assert.equal(draw([months, weekly("2026-12-08", 3)], w, "none"), null);
});

test("the source reaching further back wins; within a month of each other, the finer one", () => {
  const y = windowOf("1y", NOW, null);
  assert.equal(pickSource([months, weekly("2026-11-02", 8)], y)?.step, "month");
  assert.equal(pickSource([months, weekly("2025-12-15", 55)], y)?.step, "reading");
  assert.equal(pickSource([months, days], y)?.step, "day");
});

test("compared with the year before, December 2026 is set against December 2025", () => {
  const w = windowOf("1y", NOW, null);
  const d = draw([months], w, "year")!;
  assert.equal(d.points.length, 12);
  assert.equal(d.compare?.length, 12);
  // The dashed line sits on this year's months.
  assert.deepEqual(d.compare!.map((p) => p.t), d.points.map((p) => p.t));
  assert.equal(d.last.v, 840);
  assert.deepEqual(d.against, { t: monthStart("2025-12"), v: 720, compared: true });
});

test("compared with the period before, 90 days of linking sites are set against the 90 days before", () => {
  const w = windowOf("90d", NOW, null);
  const d = draw([days], w, "period")!;
  assert.equal(d.step, "day");
  assert.ok(Math.abs(d.points.length - d.compare!.length) <= 1);
  assert.equal(d.against?.compared, true);
  assert.equal(d.last.v - d.against!.v, 90);
});

test("a compare with fewer than four points is left out, and the change falls back to the period's start", () => {
  const w = windowOf("30d", NOW, null);
  const d = draw([weekly("2026-12-01", 4)], w, "period")!;
  assert.equal(d.compare, null);
  assert.equal(d.against?.compared, false);
  // "All" has no period before it.
  const all = draw([months], windowOf("all", NOW, months.points[0].t), "period")!;
  assert.equal(all.compare, null);
});

test("calendar arithmetic and lookups", () => {
  assert.equal(new Date(addMonths(at("2026-01-31"), 1)).toISOString().slice(0, 10), "2026-02-28");
  assert.equal(new Date(addMonths(monthStart("2026-03"), -12)).toISOString().slice(0, 10), "2025-03-01");
  const pts: Point[] = [{ t: 10, v: 1 }, { t: 20, v: 2 }, { t: 40, v: 3 }];
  assert.equal(nearest(pts, 26)?.v, 2);
  assert.equal(nearest(pts, 31)?.v, 3);
  assert.equal(nearest([], 5), null);
  assert.equal(readingStep(weekly("2026-10-01", 6).points), "week");
  assert.equal(readingStep(days.points.slice(0, 10)), "day");
});

test("a monthly line ends on the newest reading, which replaces its month", () => {
  const months = ["2026-09", "2026-10", "2026-11", "2026-12"].map((m, i) => ({ t: monthStart(m), v: [150, 147, 194, 93][i] }));
  const dec19 = { t: Date.parse("2026-12-19T11:54:45Z"), v: 93 };
  const dec26 = { t: Date.parse("2026-12-26T12:37:05Z"), v: 114 };
  const out = endOnReading(months, [dec19, dec26]);
  assert.deepEqual(out.map((p) => p.v), [150, 147, 194, 114]);
  assert.equal(out[3].t, dec26.t);
  // A reading older than the last month changes nothing; nor does having none.
  assert.equal(endOnReading(months, [{ t: Date.parse("2026-11-20T00:00:00Z"), v: 1 }]), months);
  assert.equal(endOnReading(months, []), months);
  // A reading in a month the history does not have yet is added after it.
  assert.deepEqual(endOnReading(months, [{ t: Date.parse("2027-01-02T00:00:00Z"), v: 120 }]).map((p) => p.v), [150, 147, 194, 93, 120]);
});

test("a fall in linking sites needs four readings and is measured against the median of the three before", () => {
  // The case that prompted it: one high reading, then a normal one.
  assert.equal(linkDrop([126, 66]), null);
  assert.equal(linkDrop([60, 126, 64, 66]), null);
  assert.deepEqual(linkDrop([120, 126, 118, 66]), { drop: 54, before: 120 });
  // Small sites: under 10 sites is not worth an alert, whatever the share.
  assert.equal(linkDrop([12, 12, 12, 4]), null);
  assert.equal(linkDrop([null, 120, 126, 118, null]), null);
});

test("linking sites by day: a day of all zeros is a gap, dates sorted and trimmed", () => {
  const rows = parseLinkHistory({
    items: [
      { date: "2026-12-02 00:00:00 +00:00", referring_domains: 70, backlinks: 5300, rank: 186 },
      { date: "2026-12-01 00:00:00 +00:00", referring_domains: 0, backlinks: 0, rank: 0 },
      { date: "2026-11-30 00:00:00 +00:00", referring_domains: 66, backlinks: 5218, rank: 0 },
      { date: "not a date", referring_domains: 1 },
    ],
  });
  assert.deepEqual(rows, [
    { date: "2026-11-30", referring_domains: 66, backlinks: 5218, rank: 0 },
    { date: "2026-12-01", referring_domains: null, backlinks: null, rank: null },
    { date: "2026-12-02", referring_domains: 70, backlinks: 5300, rank: 186 },
  ]);
  assert.deepEqual(parseLinkHistory(null), []);
});

test("the history requests are charged by month since October 2020 and by day since 30 January 2019", () => {
  assert.equal(monthsOfHistory(new Date("2026-12-28T00:00:00Z")), 75);
  assert.equal(monthsOfHistory(new Date("2020-10-05T00:00:00Z")), 1);
  assert.equal(daysOfLinks(new Date("2019-01-30T15:00:00Z")), 1);
  assert.equal(daysOfLinks(new Date("2019-02-01T00:00:00Z")), 3);
});

// ── Daily readings, on the app's own schema ────────────────────────

let db: DatabaseSync;
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../src/server/schema.sql", import.meta.url), "utf8"));
  initDB({
    STORAGE: {
      async query(sql: string, params: unknown[] = []) {
        const st = db.prepare(sql);
        const p = params as (string | number | null)[];
        if (/^\s*(select|with|pragma)\b/i.test(sql)) return { rows: st.all(...p) as Record<string, unknown>[] };
        const r = st.run(...p);
        return { rows: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
    },
  });
});

test("a site is read again a week after its last reading, or a day after when readings are daily", async () => {
  await getSettings();
  await run("INSERT INTO projects (id, domain) VALUES ('p1', 'example.com')");
  await run(
    "INSERT INTO reports (id, kind, subject, cache_key, location_code, language_code, params, data, cost, fetched_at) VALUES ('r1', 'overview', 'example.com', 'k', 2840, 'en', '{}', '{}', 0.036, '2026-12-26T12:00:00.000Z')",
  );
  const now = new Date("2026-12-27T13:00:00Z");
  assert.equal((await getSettings()).snapshot_cadence, "weekly");
  assert.equal((await nextSnapshot(await getSettings(), now)).due?.toISOString(), "2027-01-02T12:00:00.000Z");

  await run("UPDATE settings SET snapshot_daily = 1 WHERE id = 1");
  const s = await getSettings();
  assert.equal(s.snapshot_cadence, "daily");
  assert.equal("snapshot_daily" in s, false);
  assert.equal((await nextSnapshot(s, now)).due?.toISOString(), "2026-12-27T12:00:00.000Z");

  // Off stays off whatever the daily flag says.
  await run("UPDATE settings SET snapshot_cadence = 'off' WHERE id = 1");
  assert.equal((await getSettings()).snapshot_cadence, "off");
  assert.equal((await nextSnapshot(await getSettings(), now)).due, null);
});

test("a saved chart view keeps known values in the chart's order and drops the rest", () => {
  assert.deepEqual(cleanView({ measures: ["links", "traffic", "links", "clicks"], period: "90d", compare: "year", table: true }),
    { measures: ["traffic", "links"], period: "90d", compare: "year", table: true });
  assert.deepEqual(cleanView({ measures: [], period: "5y", compare: "month", table: "yes" }), DEFAULT_VIEW);
  assert.deepEqual(cleanView(null), DEFAULT_VIEW);
  assert.deepEqual(cleanView("traffic"), DEFAULT_VIEW);
});

test("a saved period with too few points shows the next longer one, and the saved one when it has them", () => {
  const monthlyOnly = (id: PeriodId) => !["30d", "60d", "90d"].includes(id);
  assert.equal(periodToShow("30d", monthlyOnly), "6m");
  assert.equal(periodToShow("90d", monthlyOnly), "6m");
  assert.equal(periodToShow("2y", monthlyOnly), "2y");
  assert.equal(periodToShow("all", (id) => id === "30d" || id === "60d"), "60d");
  assert.equal(periodToShow("1y", () => false), "1y");
});
