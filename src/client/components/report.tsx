import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useHostChanges } from "@clawnify/app/client";
import { api, ApiError, qs } from "@/api";
import { useApp } from "@/context";
import { ago, usd } from "@/lib/format";
import type { Kind, ReportAnswer } from "@/types";
import { Button } from "./ui/button";
import { EmptyState, Skeleton } from "./shared";

export interface ReportParams {
  kind: Kind;
  subject: string;
  loc?: number;
  lang?: string;
  rows?: number;
  competitors?: string[];
  broken?: boolean;
  source?: string;
}

export interface ViewState {
  page: number;
  limit?: number;
  sort?: string;
  dir?: "asc" | "desc";
  search?: string;
  cluster?: string;
  questions?: boolean;
  intent?: string;
}

/** Requests already fetched automatically this session, so a failure is not retried in a loop. */
const autoTried = new Set<string>();

/**
 * A report as the page shows it: the saved copy when there is one (free), or a
 * fetch from DataForSEO when there is none: on its own when the estimate is
 * under the confirm threshold, after a click when it is over.
 */
export function useReport<R, S>(p: ReportParams | null, view: ViewState, opts: { auto?: boolean } = {}) {
  const auto = opts.auto ?? true;
  const { status, setError, confirmSpend, refresh: refreshStatus } = useApp();
  const [answer, setAnswer] = useState<ReportAnswer<R, S> | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);

  const base = p
    ? { subject: p.subject, location_code: p.loc, language_code: p.lang, rows: p.rows, competitors: p.competitors?.join(","), broken: p.broken ? 1 : undefined, source: p.source }
    : null;
  const key = p ? JSON.stringify([p.kind, base]) : null;
  const path = p && base
    ? `/api/reports/${p.kind}${qs({ ...base, page: view.page, limit: view.limit ?? 50, sort: view.sort, dir: view.dir, search: view.search, cluster: view.cluster, questions: view.questions ? 1 : undefined, intent: view.intent })}`
    : null;
  const latest = useRef(path);
  latest.current = path;

  const load = useCallback(async () => {
    if (!path) return setAnswer(null);
    setLoading(true);
    try {
      const a = await api<ReportAnswer<R, S>>("GET", path);
      if (latest.current === path) setAnswer(a);
    } catch (e) {
      if (latest.current === path) setFailure(e instanceof ApiError ? e : new ApiError(String(e), 0, null, null, false));
    } finally {
      if (latest.current === path) setLoading(false);
    }
  }, [path]);

  const fetchNow = useCallback(
    async (opts: { ask?: boolean } = {}) => {
      if (!p || !base) return;
      const estimate = answer?.estimate ?? 0;
      const over = estimate > (status?.settings.confirm_over ?? 0.5);
      if ((opts.ask || over) && !(await confirmSpend(`Fetch this report from DataForSEO`, estimate))) return;
      setFetching(true);
      setFailure(null);
      try {
        await api("POST", `/api/reports/${p.kind}`, {
          subject: p.subject, location_code: p.loc, language_code: p.lang, rows: p.rows, competitors: p.competitors, broken: p.broken, source: p.source, confirm: true,
        });
        await load();
        void refreshStatus();
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(String(e), 0, null, null, false);
        setFailure(err);
        if (!["not_connected", "funds", "backlinks_access"].includes(err.reason ?? "")) setError(err.message);
      } finally {
        setFetching(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, answer?.estimate, status?.settings.confirm_over, load],
  );

  useEffect(() => {
    setFailure(null);
    void load();
  }, [load]);
  useHostChanges(() => void load());

  // Never fetched: fetch it now when it is cheap enough to need no question.
  useEffect(() => {
    if (!auto || !key || !answer || answer.report || answer.needs_confirm || fetching || !status?.dataforseo.connected) return;
    if (autoTried.has(key)) return;
    autoTried.add(key);
    void fetchNow();
  }, [auto, key, answer, fetching, status?.dataforseo.connected, fetchNow]);

  return { answer, loading, fetching, failure, fetchNow, reload: load };
}

export type ReportState<R, S> = ReturnType<typeof useReport<R, S>>;

/** Elapsed seconds while something runs, so a slow answer reads as slow, not broken. */
function useElapsed(running: boolean) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!running) return setS(0);
    const start = Date.now();
    const t = setInterval(() => setS(Math.round((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running]);
  return s;
}

export function ConnectNotice() {
  return (
    <EmptyState
      title="Connect DataForSEO to load reports"
      detail={
        <>
          In Clawnify, open Integrations, choose DataForSEO and paste the API login and password from app.dataforseo.com/api-access. DataForSEO is pay as you go,
          with no subscription: every report here shows its price before it runs.
        </>
      }
    />
  );
}

/** What a failed fetch means and what to do about it. */
function FailureNotice({ failure, onRetry }: { failure: ApiError; onRetry: () => void }) {
  if (failure.reason === "not_connected") return <ConnectNotice />;
  const title =
    failure.reason === "funds" ? "Your DataForSEO balance is too low for this report"
    : failure.reason === "backlinks_access" ? "This DataForSEO account has no backlinks access"
    : "DataForSEO could not load this report";
  return <EmptyState title={title} detail={failure.message} action={<Button variant="secondary" onClick={onRetry}>Try again</Button>} />;
}

/** The report's frame: loading, never fetched, failed, or the saved copy with when it was fetched and a refresh. */
export function ReportGate<R, S>({
  state, children, emptyRows,
}: {
  state: ReportState<R, S>;
  children: (answer: ReportAnswer<R, S> & { report: NonNullable<ReportAnswer<R, S>["report"]> }) => ReactNode;
  /** Shown instead of the body when the saved report has no rows at all. */
  emptyRows?: string;
}) {
  const { status } = useApp();
  const { answer, loading, fetching, failure, fetchNow } = state;
  const seconds = useElapsed(fetching);
  if (fetching) return <Skeleton rows={8} label={`Asking DataForSEO · ${seconds}s`} />;
  if (failure && !answer?.report) return <FailureNotice failure={failure} onRetry={() => void fetchNow()} />;
  if (!answer || (loading && !answer.report)) return <Skeleton rows={8} />;
  if (!answer.report) {
    if (status && !status.dataforseo.connected) return <ConnectNotice />;
    return (
      <EmptyState
        title="This report has not been fetched yet"
        detail={`Fetching it from DataForSEO costs about ${usd(answer.estimate ?? 0)}. It is saved, so opening it again is free.`}
        action={<Button onClick={() => void fetchNow({ ask: true })}>Fetch report · {usd(answer.estimate ?? 0)}</Button>}
      />
    );
  }
  const report = answer.report;
  return (
    <div className="flex flex-col gap-4">
      {emptyRows && report.rows_saved === 0 ? <EmptyState title={emptyRows} /> : children({ ...answer, report })}
      <Saved fetchedAt={report.fetched_at} cost={report.cost} estimate={answer.estimate ?? null} onRefresh={() => void fetchNow({ ask: true })} />
    </div>
  );
}

/** When the saved copy was fetched and for how much, with a refresh at its price. */
export function Saved({ fetchedAt, cost, estimate, onRefresh }: { fetchedAt: string; cost: number; estimate: number | null; onRefresh: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-[0.75rem] text-muted-foreground">
      <span>
        Saved {ago(fetchedAt)} · cost {usd(cost)}
      </span>
      <Button variant="ghost" onClick={onRefresh} className="h-6 text-[0.75rem]">
        <RefreshCw aria-hidden />
        Refresh{estimate !== null ? ` · ${usd(estimate)}` : ""}
      </Button>
    </div>
  );
}

/** A value that settles: it follows `value` once it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** View state for a report table, reset to page one whenever the filter changes. */
export function useView(initial: Partial<ViewState> = {}) {
  const [view, setView] = useState<ViewState>({ page: 1, ...initial });
  const set = useCallback((patch: Partial<ViewState>) => setView((v) => ({ ...v, ...patch, page: patch.page ?? 1 })), []);
  const sortBy = useCallback(
    (k: string) => setView((v) => ({ ...v, page: 1, sort: k, dir: v.sort === k && v.dir === "desc" ? "asc" : "desc" })),
    [],
  );
  return useMemo(() => ({ view, set, sortBy }), [view, set, sortBy]);
}
