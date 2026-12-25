// Every DataForSEO call goes through here: it reaches the API through the
// workspace's DataForSEO connection (the app never holds the login), turns
// DataForSEO's status codes into errors a person can act on, and records what
// each call cost, as DataForSEO reports it.
//
// Endpoints, fields and status codes were read from DataForSEO's published
// OpenAPI spec (github.com/dataforseo/OpenApiDocumentation) and checked against
// live answers on 2026-12-19.

import { connect, describe, type ConnectionsEnv } from "@clawnify/connections";
import { newId, run } from "./store.js";

export const DATAFORSEO = "dataforseo";

export type DfsErrorKind = "not_connected" | "funds" | "access" | "backlinks_access" | "limit" | "input" | "provider";

export class DfsError extends Error {
  constructor(
    message: string,
    readonly kind: DfsErrorKind,
    readonly code: number | null = null,
  ) {
    super(message);
  }
}

/** Codes that mean a task is not finished yet: handed to a worker, or still in the queue. */
export const IN_PROGRESS = new Set([40601, 40602]);
/** "No Search Results": a real answer with nothing in it, not a failure. */
export const NO_RESULTS = 40102;

/** What a DataForSEO status code means for the person using the app. */
export function explain(code: number | null | undefined, message?: string | null): DfsError {
  const msg = message ?? "DataForSEO did not answer";
  switch (code) {
    case 40100:
      return new DfsError("DataForSEO refused the login. Reconnect DataForSEO in Clawnify → Integrations.", "access", code);
    case 40104:
      return new DfsError("Your DataForSEO account needs verifying first, at app.dataforseo.com.", "access", code);
    case 40200:
    case 40210:
      return new DfsError("Your DataForSEO balance is too low for this. Top it up at app.dataforseo.com.", "funds", code);
    case 40201:
      return new DfsError("DataForSEO has paused your account. Contact support@dataforseo.com.", "access", code);
    case 40203:
      return new DfsError("This would pass the spending limit set on your DataForSEO account (app.dataforseo.com/api-settings).", "funds", code);
    case 40204:
      return new DfsError("Backlink data needs backlinks access turned on for your DataForSEO account, at app.dataforseo.com/backlinks-subscription.", "backlinks_access", code);
    case 40202:
    case 40209:
    case 40205:
    case 40206:
      return new DfsError("DataForSEO is limiting how fast this account can ask. Try again in a minute.", "limit", code);
    default:
      if (code && code >= 40400 && code < 40600) return new DfsError(`DataForSEO could not use this request: ${msg}`, "input", code);
      return new DfsError(`DataForSEO: ${msg}`, "provider", code ?? null);
  }
}

export async function dataforseoConnected(env: ConnectionsEnv): Promise<boolean> {
  const all = await describe(env, undefined, [{ service: DATAFORSEO, as: "integration" as const }]);
  return all.some((s) => s.id === DATAFORSEO && s.connected);
}

export interface DfsTask<R = unknown> {
  id?: string;
  status_code?: number;
  status_message?: string;
  cost?: number;
  data?: { tag?: string | null } & Record<string, unknown>;
  result?: R[] | null;
}
interface DfsResponse<R> {
  status_code?: number;
  status_message?: string;
  cost?: number;
  tasks?: DfsTask<R>[] | null;
}

async function request<R>(env: ConnectionsEnv, method: "GET" | "POST", endpoint: string, body?: unknown[]): Promise<DfsResponse<R>> {
  try {
    return (await connect(DATAFORSEO, env).rawRequest({ method, endpoint, ...(body ? { body } : {}) })) as DfsResponse<R>;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // The broker passes DataForSEO's own message on an HTTP error; its code is in it.
    const code = Number(message.match(/\b(40\d{3}|50\d{3})\b/)?.[1]) || null;
    if (code) throw explain(code, message);
    // The broker's words when the workspace has no DataForSEO connection ("No dataforseo connection for org").
    if (/\bno \S+ connection\b|not connected|needs the clawnify credentials/i.test(message)) {
      throw new DfsError("Connect DataForSEO in Clawnify → Integrations to load this.", "not_connected");
    }
    throw new DfsError(`Could not reach DataForSEO: ${message}`, "provider");
  }
}

async function record(kind: string, endpoint: string, cost: number | undefined): Promise<void> {
  if (!cost) return;
  await run("INSERT INTO spend (id, kind, endpoint, cost) VALUES (?, ?, ?, ?)", [newId(), kind, endpoint, cost]).catch(() => undefined);
}

/**
 * One live request with one task, the shape of every live endpoint. Returns the
 * task's first result (null when DataForSEO found nothing) and what it cost.
 */
export async function live<R>(env: ConnectionsEnv, kind: string, endpoint: string, task: Record<string, unknown>): Promise<{ result: R | null; cost: number }> {
  const res = await request<R>(env, "POST", endpoint, [task]);
  if (res?.status_code !== 20000) throw explain(res?.status_code, res?.status_message);
  await record(kind, endpoint, res.cost);
  const t = res.tasks?.[0];
  if (!t) throw new DfsError("DataForSEO returned no task", "provider");
  if (t.status_code === NO_RESULTS) return { result: null, cost: res.cost ?? 0 };
  if (t.status_code !== 20000) throw explain(t.status_code, t.status_message);
  return { result: t.result?.[0] ?? null, cost: res.cost ?? 0 };
}

/** Posts up to 100 tasks in one request. Returns each task as DataForSEO answered it, in order. */
export async function post(env: ConnectionsEnv, kind: string, endpoint: string, tasks: Record<string, unknown>[]): Promise<DfsTask[]> {
  if (!tasks.length) return [];
  if (tasks.length > 100) throw new Error("DataForSEO takes at most 100 tasks per request");
  const res = await request(env, "POST", endpoint, tasks);
  if (res?.status_code !== 20000) throw explain(res?.status_code, res?.status_message);
  await record(kind, endpoint, res.cost);
  return res.tasks ?? [];
}

/**
 * A GET for a posted task's result or a free lookup. Returns the first task as
 * it is. Nothing is recorded: a task's result repeats the cost it was charged
 * when it was posted, and charging it is the post's.
 */
export async function fetchTask<R>(env: ConnectionsEnv, endpoint: string): Promise<DfsTask<R>> {
  const res = await request<R>(env, "GET", endpoint);
  if (res?.status_code !== 20000) throw explain(res?.status_code, res?.status_message);
  const t = res.tasks?.[0];
  if (!t) throw new DfsError("DataForSEO returned no task", "provider");
  return t;
}

// ── Free lookups ───────────────────────────────────────────────────

export interface Account {
  login: string;
  balance: number | null;
}

/** The account's login and balance. Free. */
export async function account(env: ConnectionsEnv): Promise<Account> {
  const t = await fetchTask<{ login?: string; money?: { balance?: number } }>(env, "/v3/appendix/user_data");
  if (t.status_code !== 20000) throw explain(t.status_code, t.status_message);
  const r = t.result?.[0];
  return { login: r?.login ?? "", balance: typeof r?.money?.balance === "number" ? r.money.balance : null };
}

export interface Market {
  location_code: number;
  name: string;
  /** Two-letter ISO country code. */
  iso: string | null;
  languages: { code: string; name: string }[];
}

/** The countries and languages DataForSEO has keyword and ranking data for. Free. */
export async function markets(env: ConnectionsEnv): Promise<Market[]> {
  type Loc = { location_code: number; location_name: string; country_iso_code?: string | null; available_languages?: { language_code: string; language_name: string }[] };
  const t = await fetchTask<Loc>(env, "/v3/dataforseo_labs/locations_and_languages");
  if (t.status_code !== 20000) throw explain(t.status_code, t.status_message);
  return (t.result ?? [])
    .map((l) => ({ location_code: l.location_code, name: l.location_name, iso: l.country_iso_code ?? null, languages: (l.available_languages ?? []).map((x) => ({ code: x.language_code, name: x.language_name })) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export { PRICE } from "../shared/price.js";

export const usd = (n: number) => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
