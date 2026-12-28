import { useState, useEffect, useCallback } from "react";

export type Route =
  | { name: "home" }
  | { name: "site"; target?: string; report: string; loc?: number; lang?: string; competitors: string[] }
  | { name: "keywords"; q?: string; report: string; loc?: number; lang?: string }
  | { name: "batch"; id?: string }
  | { name: "lists"; id?: string }
  | { name: "ranks"; project?: string; keyword?: string }
  | { name: "audit"; project?: string; audit?: string; list?: string }
  | { name: "settings" }
  | { name: "not-found" };

function parse(pathname: string, search: string): Route {
  const q = new URLSearchParams(search);
  const opt = (k: string) => q.get(k) || undefined;
  const loc = Number(q.get("loc")) || undefined;
  if (pathname === "/") return { name: "home" };
  if (pathname === "/site") {
    return { name: "site", target: opt("target"), report: opt("report") ?? "overview", loc, lang: opt("lang"), competitors: (q.get("c") ?? "").split(",").filter(Boolean) };
  }
  if (pathname === "/keywords") return { name: "keywords", q: opt("q"), report: opt("report") ?? "overview", loc, lang: opt("lang") };
  if (pathname === "/batch") return { name: "batch", id: opt("id") };
  if (pathname === "/lists") return { name: "lists", id: opt("id") };
  if (pathname === "/ranks") return { name: "ranks", project: opt("project"), keyword: opt("keyword") };
  if (pathname === "/audit") return { name: "audit", project: opt("project"), audit: opt("audit"), list: opt("list") };
  if (pathname === "/settings") return { name: "settings" };
  return { name: "not-found" };
}

const current = () => window.location.pathname + window.location.search;

export function useRouter() {
  const [path, setPath] = useState<string>(current);
  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    if (to === current()) return;
    if (opts?.replace) window.history.replaceState(null, "", to);
    else window.history.pushState(null, "", to);
    setPath(current());
  }, []);
  useEffect(() => {
    const handler = () => setPath(current());
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);
  const url = new URL(path, window.location.origin);
  return { path, route: parse(url.pathname, url.search), navigate };
}

export type Navigate = (to: string, opts?: { replace?: boolean }) => void;

/** A path with query values, leaving out the empty ones. */
export function link(pathname: string, params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `${pathname}?${s}` : pathname;
}
