// Site audits: DataForSEO crawls a project's site, the app polls until the
// crawl finishes and keeps its summary. The pages behind each issue are read
// from DataForSEO when someone opens the issue (free), for as long as
// DataForSEO still holds the crawl.

import type { ConnectionsEnv } from "@clawnify/connections";
import { DfsError, fetchTask, IN_PROGRESS, live, post, PRICE } from "./dfs.js";
import { ISSUES, parseAuditSummary, parseCrawledLinks, parseCrawledPages } from "./parse.js";
import { get, newId, nowIso, query, run, type AuditRow, type Project } from "./store.js";

const HOUR = 60 * 60 * 1000;
/** A crawl not finished after a day is given up on. */
const CRAWL_TIMEOUT = 24 * HOUR;
export const MAX_PAGES = 25_000;

export const auditCost = (pages: number, javascript: boolean) => PRICE.crawl(pages, javascript);

export async function startAudit(env: ConnectionsEnv, project: Project, maxPages: number, javascript: boolean): Promise<AuditRow> {
  const crawling = await get<{ id: string }>("SELECT id FROM audits WHERE project_id = ? AND status = 'crawling'", [project.id]);
  if (crawling) throw new DfsError("An audit of this site is already running", "input");
  const id = newId();
  const pages = Math.min(Math.max(1, Math.round(maxPages)), MAX_PAGES);
  const [t] = await post(env, "audit", "/v3/on_page/task_post", [{
    target: project.domain,
    max_crawl_pages: pages,
    ...(javascript ? { enable_javascript: true } : {}),
    tag: id,
  }]);
  if (t?.status_code !== 20100 || !t.id) throw new DfsError(`DataForSEO did not start the crawl: ${t?.status_message ?? "no reason given"}`, "provider", t?.status_code ?? null);
  await run("INSERT INTO audits (id, project_id, task_id, max_pages, javascript) VALUES (?, ?, ?, ?, ?)", [id, project.id, t.id, pages, javascript ? 1 : 0]);
  return (await get<AuditRow>("SELECT * FROM audits WHERE id = ?", [id]))!;
}

export async function crawling(): Promise<number> {
  return (await get<{ n: number }>("SELECT COUNT(*) AS n FROM audits WHERE status = 'crawling'"))?.n ?? 0;
}

/** Checks each running crawl once: saves the ones that finished. */
export async function pollAudits(env: ConnectionsEnv, now: Date): Promise<void> {
  const running = await query<AuditRow>("SELECT * FROM audits WHERE status = 'crawling' ORDER BY started_at LIMIT 5");
  for (const a of running) {
    const age = now.getTime() - Date.parse(a.started_at);
    try {
      const t = await fetchTask(env, `/v3/on_page/summary/${a.task_id}`);
      const result = t.result?.[0] as { crawl_progress?: string; crawl_status?: { pages_crawled?: number } } | undefined;
      if (t.status_code === 20000 && result?.crawl_progress === "finished") {
        const s = parseAuditSummary(result);
        await run("UPDATE audits SET status = 'done', score = ?, pages_crawled = ?, summary = ?, finished_at = ?, error = NULL WHERE id = ?", [
          s.score, s.crawled, JSON.stringify(s), nowIso(), a.id,
        ]);
      } else if (t.status_code === 20000) {
        const n = result?.crawl_status?.pages_crawled;
        if (typeof n === "number") await run("UPDATE audits SET pages_crawled = ? WHERE id = ?", [n, a.id]);
        if (age > CRAWL_TIMEOUT) await fail(a.id, "The crawl did not finish within a day");
      } else if (IN_PROGRESS.has(t.status_code ?? 0)) {
        // Still queued or crawling at DataForSEO.
        if (age > CRAWL_TIMEOUT) await fail(a.id, "The crawl did not finish within a day");
      } else if (t.status_code && t.status_code >= 40000 && t.status_code < 50000) {
        await fail(a.id, `DataForSEO stopped the crawl: ${t.status_message ?? "no reason given"}`);
      }
    } catch (err) {
      if (age > CRAWL_TIMEOUT) await fail(a.id, err instanceof Error ? err.message : String(err));
    }
  }
}

async function fail(id: string, error: string) {
  await run("UPDATE audits SET status = 'failed', error = ?, finished_at = ? WHERE id = ?", [error.slice(0, 500), nowIso(), id]);
}

/** What can be listed for a finished audit, besides one list per issue check. */
export const LISTS = {
  pages: "All crawled pages",
  "broken-links": "Broken links",
  "outgoing-links": "Outgoing links",
  "non-indexable": "Pages search engines are kept from indexing",
  "duplicate-titles": "Pages sharing a title",
  "duplicate-descriptions": "Pages sharing a description",
} as const;

export const isList = (v: string) => v in LISTS || v in ISSUES;
export const listLabel = (v: string) => (LISTS as Record<string, string>)[v] ?? ISSUES[v]?.label ?? v;

export type ListAnswer =
  | { type: "pages"; total: number; rows: ReturnType<typeof parseCrawledPages>["rows"] }
  | { type: "links"; total: number; rows: ReturnType<typeof parseCrawledLinks>["rows"] }
  | { type: "reasons"; total: number; rows: { url: string; reason: string | null }[] };

/** One page of the pages or links behind an issue, read from the crawl at DataForSEO. Free. */
export async function auditList(env: ConnectionsEnv, a: AuditRow, list: string, offset: number, limit: number): Promise<ListAnswer> {
  if (!a.task_id) throw new DfsError("This audit has no crawl to read", "input");
  const base = { id: a.task_id, offset, limit };
  try {
    if (list === "broken-links" || list === "outgoing-links") {
      const filters = list === "broken-links" ? [["is_broken", "=", true]] : [["direction", "=", "external"]];
      const r = await live(env, "audit", "/v3/on_page/links", { ...base, filters });
      return { type: "links", ...parseCrawledLinks(r.result) };
    }
    if (list === "non-indexable") {
      const r = await live<{ total_items_count?: number; items?: { url?: string; reason?: string }[] }>(env, "audit", "/v3/on_page/non_indexable", base);
      const rows = (r.result?.items ?? []).filter((x) => x.url).map((x) => ({ url: x.url!, reason: x.reason ?? null }));
      return { type: "reasons", total: r.result?.total_items_count ?? rows.length, rows };
    }
    const filter =
      list === "pages" ? null
      : list === "duplicate-titles" ? ["duplicate_title", "=", true]
      : list === "duplicate-descriptions" ? ["duplicate_description", "=", true]
      : [`checks.${list}`, "=", true];
    const r = await live(env, "audit", "/v3/on_page/pages", { ...base, ...(filter ? { filters: [filter] } : {}), order_by: ["onpage_score,asc"] });
    return { type: "pages", ...parseCrawledPages(r.result) };
  } catch (err) {
    if (err instanceof DfsError && (err.code === 40401 || err.code === 40403 || err.code === 40105)) {
      throw new DfsError("DataForSEO no longer holds this crawl's pages. Run a new audit to list them.", "input", err.code);
    }
    throw err;
  }
}
