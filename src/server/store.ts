// Reads and writes on the app's own database.

import { query, get, run } from "@clawnify/db";

export { query, get, run };

export const newId = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

export function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** A domain as people type it, reduced to its host: no scheme, www, path or port. */
export function bareDomain(input: string): string {
  let s = input.trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "");
  s = s.split(/[/?#]/)[0].split(":")[0];
  return s.replace(/\.+$/, "");
}

/** Keywords as people paste them: one per line or comma-separated, trimmed, lowercased, unique, at most `max`. */
export function keywordList(input: unknown, max: number): string[] {
  const parts = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\n,]+/) : [];
  const seen = new Set<string>();
  for (const p of parts) {
    if (typeof p !== "string") continue;
    const k = p.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200);
    if (k) seen.add(k);
    if (seen.size >= max) break;
  }
  return [...seen];
}

/** True when `host` is `domain` or one of its subdomains. */
export function onDomain(host: string | null | undefined, domain: string): boolean {
  const h = bareDomain(host ?? "");
  const d = bareDomain(domain);
  return !!h && !!d && (h === d || h.endsWith(`.${d}`));
}

export type Cadence = "daily" | "weekly" | "off";

export interface Settings {
  location_code: number;
  language_code: string;
  confirm_over: number;
  rank_cadence: Cadence;
  rank_depth: number;
  /** How often each site's numbers are read: stored as snapshot_cadence (on or off) and snapshot_daily. */
  snapshot_cadence: Cadence;
  audit_max_pages: number;
  audit_javascript: boolean;
  next_step_at: string | null;
  job_id: string | null;
  last_error: string | null;
  snapshot_failed_at: string | null;
}

export async function getSettings(): Promise<Settings> {
  type Row = Omit<Settings, "audit_javascript" | "snapshot_cadence"> & { audit_javascript: number; snapshot_cadence: "weekly" | "off"; snapshot_daily: number | null };
  let r = await get<Row>("SELECT * FROM settings WHERE id = 1");
  if (!r) {
    await run("INSERT OR IGNORE INTO settings (id) VALUES (1)");
    r = await get<Row>("SELECT * FROM settings WHERE id = 1");
  }
  if (!r) throw new Error("Settings are missing: the database schema was not applied");
  const { snapshot_daily, ...rest } = r;
  return { ...rest, audit_javascript: !!r.audit_javascript, snapshot_cadence: r.snapshot_cadence === "off" ? "off" : snapshot_daily ? "daily" : "weekly" };
}

export interface Project {
  id: string;
  domain: string;
  name: string;
  created_at: string;
  competitors: { id: string; domain: string }[];
}

export async function listProjects(): Promise<Project[]> {
  const projects = await query<Omit<Project, "competitors">>("SELECT id, domain, name, created_at FROM projects ORDER BY created_at");
  const comps = await query<{ id: string; project_id: string; domain: string }>("SELECT id, project_id, domain FROM competitors ORDER BY created_at");
  return projects.map((p) => ({ ...p, competitors: comps.filter((c) => c.project_id === p.id).map(({ id, domain }) => ({ id, domain })) }));
}

export async function getProject(id: string): Promise<Project | null> {
  return (await listProjects()).find((p) => p.id === id) ?? null;
}

export interface TrackedRow {
  id: string;
  project_id: string;
  keyword: string;
  location_code: number;
  language_code: string;
  volume: number | null;
  kd: number | null;
  cpc: number | null;
  intent: string | null;
  task_id: string | null;
  posted_at: string | null;
  position: number | null;
  url: string | null;
  previous_position: number | null;
  best_position: number | null;
  checked_at: string | null;
  error: string | null;
  created_at: string;
}

export interface AuditRow {
  id: string;
  project_id: string;
  task_id: string | null;
  status: "crawling" | "done" | "failed";
  max_pages: number;
  javascript: number;
  pages_crawled: number;
  score: number | null;
  summary: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}
