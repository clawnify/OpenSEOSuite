// Keyword lists against a real SQLite database with the app's schema, so the
// bulk writes (json_each), duplicate skipping, paging and CSV are exercised as
// they run in the app.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { initDB } from "@clawnify/db";
import {
  addFromRows, addTyped, allKeywords, createList, deleteList, listKeywords, listLists, listTotals, LOOKUP_PER_CALL, plan, refusal, removeKeywords, staleCount, toCsv,
} from "../src/server/lists.ts";
import type { KeywordRow } from "../src/server/parse.ts";

let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync(new URL("../src/server/schema.sql", import.meta.url), "utf8"));
  initDB({
    STORAGE: {
      async query(sql: string, params: unknown[] = []) {
        const st = db.prepare(sql);
        const p = params as (string | number | null)[];
        if (/^\s*(select|with|pragma)\b/i.test(sql) || /\breturning\b/i.test(sql)) return { rows: st.all(...p) as Record<string, unknown>[] };
        const r = st.run(...p);
        return { rows: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
    },
  });
});

const US = { location_code: 2840, language_code: "en" };

const row = (keyword: string, volume: number | null, extra: Partial<KeywordRow> = {}): KeywordRow => ({
  keyword, volume, kd: 20, cpc: 1.5, competition: "LOW", intent: "commercial", intents: [], cluster: keyword, trend: 10,
  months: [1, 2, 3], ref_domains: 4, words: keyword.split(" ").length, ...extra,
});

test("adding from a report keeps its numbers and skips keywords already in the list", async () => {
  const l = await createList("Comparison pages", US);
  const first = await addFromRows(l.id, [row("seo tool", 900, { months: [5, 6, 7], cluster: "seo tools" }), row("rank tracker", 400)], "2026-12-20T10:00:00.000Z");
  assert.deepEqual(first, { added: 2, skipped: 0 });
  const second = await addFromRows(l.id, [row("seo tool", 1), row("keyword list", 50)], "2026-12-21T10:00:00.000Z");
  assert.deepEqual(second, { added: 1, skipped: 1 });
  const { rows, total } = await listKeywords(l.id, { offset: 0, limit: 50 });
  assert.equal(total, 3);
  const seo = rows.find((r) => r.keyword === "seo tool")!;
  assert.equal(seo.volume, 900, "an existing keyword keeps its numbers");
  assert.deepEqual(seo.months, [5, 6, 7]);
  assert.equal(seo.cluster, "seo tools");
  assert.equal(seo.checked_at, "2026-12-20T10:00:00.000Z");
});

test("a thousand-plus keywords are written in chunks and all arrive", async () => {
  const l = await createList("Big", US);
  const many = Array.from({ length: 2500 }, (_, i) => row(`keyword ${i}`, i));
  assert.deepEqual(await addFromRows(l.id, many, "2026-12-20T10:00:00.000Z"), { added: 2500, skipped: 0 });
  const t = await listTotals(l.id);
  assert.equal(t.keywords, 2500);
  assert.equal(t.volume, (2499 * 2500) / 2);
});

test("typed keywords: the list's own, the ones DataForSEO refuses, and the new ones are told apart", async () => {
  const l = await createList("Typed", US);
  await addFromRows(l.id, [row("seo tool", 900)], "2026-12-20T10:00:00.000Z");
  const long = "a".repeat(81);
  const wordy = "one two three four five six seven eight nine ten eleven";
  const p = await plan(l.id, ["seo tool", long, wordy, "rank tracker", "keyword list"]);
  assert.equal(p.present, 1);
  assert.deepEqual(p.refused.map((r) => r.keyword), [long, wordy]);
  assert.deepEqual(p.fresh, ["rank tracker", "keyword list"]);
  assert.equal(p.over, 0);
  assert.ok(Math.abs(p.cost - (0.012 + 2 * 0.00012)) < 1e-9);
  assert.equal(refusal("a".repeat(80)), null);
});

test("one call looks up at most LOOKUP_PER_CALL new keywords and says how many are left", async () => {
  const l = await createList("Huge", US);
  const typed = Array.from({ length: LOOKUP_PER_CALL + 5 }, (_, i) => `term ${i}`);
  const p = await plan(l.id, typed);
  assert.equal(p.fresh.length, LOOKUP_PER_CALL);
  assert.equal(p.over, 5);
});

test("without DataForSEO the typed keywords are still saved, unread, with the reason", async () => {
  const l = await createList("Offline", US);
  const out = await addTyped({} as never, l, ["rank tracker", "keyword list"]);
  assert.equal(out.added, 2);
  assert.equal(out.not_looked_up, 2);
  assert.ok(out.error);
  assert.equal(await staleCount(l.id, new Date().toISOString()), 2);
  assert.equal((await listTotals(l.id)).unchecked, 2);
});

test("sorting puts missing numbers last, and search treats % and _ literally", async () => {
  const l = await createList("Sort", US);
  await addFromRows(l.id, [row("a_b", 10), row("axb", 30), row("100% free", null), row("cheap", 20, { intent: "transactional" })], "2026-12-20T10:00:00.000Z");
  const byVolume = await listKeywords(l.id, { offset: 0, limit: 10, sort: "volume", dir: "desc" });
  assert.deepEqual(byVolume.rows.map((r) => r.keyword), ["axb", "cheap", "a_b", "100% free"]);
  const asc = await listKeywords(l.id, { offset: 0, limit: 10, sort: "volume", dir: "asc" });
  assert.equal(asc.rows.at(-1)!.keyword, "100% free");
  assert.deepEqual((await listKeywords(l.id, { offset: 0, limit: 10, search: "_" })).rows.map((r) => r.keyword), ["a_b"]);
  assert.deepEqual((await listKeywords(l.id, { offset: 0, limit: 10, search: "%" })).rows.map((r) => r.keyword), ["100% free"]);
  assert.deepEqual((await listKeywords(l.id, { offset: 0, limit: 10, intent: "transactional" })).rows.map((r) => r.keyword), ["cheap"]);
  const page2 = await listKeywords(l.id, { offset: 2, limit: 2, sort: "volume", dir: "desc" });
  assert.equal(page2.total, 4);
  assert.deepEqual(page2.rows.map((r) => r.keyword), ["a_b", "100% free"]);
});

test("removing and deleting", async () => {
  const l = await createList("Remove", US);
  const other = await createList("Other market", { location_code: 2826, language_code: "en" });
  await addFromRows(l.id, [row("a", 1), row("b", 2), row("c", 3)], "2026-12-20T10:00:00.000Z");
  assert.equal(await removeKeywords(l.id, ["a", "c", "not there"]), 2);
  assert.deepEqual((await allKeywords(l.id)).map((r) => r.keyword), ["b"]);
  const us = await listLists({ ...US, offset: 0, limit: 10 });
  assert.deepEqual(us.items.map((x) => x.name), ["Remove"]);
  assert.equal(us.items[0].keywords, 1);
  assert.equal((await listLists({ offset: 0, limit: 10 })).total, 2);
  await deleteList(l.id);
  assert.equal((await listLists({ offset: 0, limit: 10 })).total, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM list_keywords").get()!.n, 0);
  assert.ok(other);
});

test("the CSV quotes what needs quoting and keeps text from running as a formula", () => {
  const csv = toCsv([
    { ...row('say "hi", now', 5), checked_at: null, added_at: "" },
    { ...row("=HYPERLINK(1)", null, { trend: -20, cpc: null, intent: null }), checked_at: "2026-12-20T10:00:00.000Z", added_at: "" },
  ]);
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines[0], "keyword,volume,kd,cpc,intent,yoy_percent,cluster,checked_at");
  assert.equal(lines[1], '"say ""hi"", now",5,20,1.5,commercial,10,"say ""hi"", now",');
  assert.equal(lines[2], "'=HYPERLINK(1),,20,,,-20,'=HYPERLINK(1),2026-12-20T10:00:00.000Z");
});
