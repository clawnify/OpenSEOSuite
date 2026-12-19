/** A failed request, with the server's reason (not_connected, funds, …) and estimate when it gave them. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: string | null,
    readonly estimate: number | null,
    readonly needsConfirm: boolean,
  ) {
    super(message);
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const opts: RequestInit = { method, headers: {} };
  if (body !== undefined) {
    (opts.headers as Record<string, string>)["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(path, opts);
  const data = (await r.json().catch(() => ({}))) as { error?: string; reason?: string; estimate?: number; needs_confirm?: boolean };
  if (!r.ok) throw new ApiError(data.error || `Request failed (${r.status})`, r.status, data.reason ?? null, data.estimate ?? null, !!data.needs_confirm);
  return data as T;
}

/** A query string from the set values only. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "" && v !== false) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}
