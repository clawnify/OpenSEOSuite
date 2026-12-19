import { useEffect, useMemo, useState } from "react";
import { api } from "@/api";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate, type Route } from "@/hooks/use-router";
import { full, usd, when } from "@/lib/format";
import { ReportGate, useDebounced, useReport, useView } from "@/components/report";
import { n, PageBody, PageHeader, Pager, SectionTitle, Table, type Column } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type BatchRoute = Extract<Route, { name: "batch" }>;

const MAX = 1000;

interface BatchRow { domain: string; rank: number | null; referring_domains: number | null; keywords: number | null; traffic: number | null; paid_keywords: number | null }

/** The domains in what was pasted: hosts only, deduplicated, in order. */
function domainsOf(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const d = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
    if (d.includes(".") && !out.includes(d)) out.push(d);
  }
  return out;
}

export function BatchPage({ route, navigate }: { route: BatchRoute; navigate: Navigate }) {
  const { data: saved, reload } = useLoad<{ items: { id: string; subject: string; fetched_at: string; cost: number }[] }>("/api/saved-reports?kind=batch&limit=20");
  const open = saved?.items.find((r) => r.id === route.id) ?? null;
  const [text, setText] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const domains = useMemo(() => domainsOf(text), [text]);
  const settled = useDebounced(domains.slice(0, MAX).join("\n"), 400);
  const [estimate, setEstimate] = useState<number | null>(null);

  useEffect(() => {
    if (open) setSubject(open.subject);
  }, [open]);

  useEffect(() => {
    if (!settled) return setEstimate(null);
    let live = true;
    void api<{ estimate: number }>("GET", `/api/estimate/batch?subject=${encodeURIComponent(settled)}`).then((r) => live && setEstimate(r.estimate)).catch(() => live && setEstimate(null));
    return () => {
      live = false;
    };
  }, [settled]);

  return (
    <>
      <PageHeader title="Batch analysis" meta={subject ? `${subject.split("\n").length} domains` : undefined} />
      <PageBody>
        <div className="grid gap-8 xl:grid-cols-[22rem_1fr]">
          <section className="flex flex-col gap-3">
            <SectionTitle hint={`Up to ${full(MAX)} domains, one per line or separated by commas.`}>Compare domains</SectionTitle>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={10} placeholder={"example.com\nrival.com\nanother.org"} aria-label="Domains to compare" className="font-mono text-[0.8125rem]" />
            <div className="flex items-center justify-between gap-3">
              <span className="text-[0.8125rem] text-muted-foreground">
                {domains.length ? `${full(Math.min(domains.length, MAX))} domains` : "No domains yet"}
                {domains.length > MAX && ` (the first ${full(MAX)} are used)`}
              </span>
              <Button
                disabled={!domains.length}
                onClick={() => {
                  setSubject(domains.slice(0, MAX).join("\n"));
                  navigate("/batch", { replace: true });
                }}
              >
                Compare{estimate !== null ? ` · ${usd(estimate)}` : ""}
              </Button>
            </div>
            {saved && saved.items.length > 0 && (
              <div className="mt-4 flex flex-col gap-2">
                <h3 className="text-[0.8125rem] font-medium text-muted-foreground">Earlier batches</h3>
                <ul className="flex flex-col">
                  {saved.items.map((r) => {
                    const list = r.subject.split("\n");
                    return (
                      <li key={r.id} className="border-b border-rule last:border-0">
                        <button type="button" onClick={() => navigate(link("/batch", { id: r.id }))}
                          className="flex h-8 w-full items-center justify-between gap-3 text-left text-[0.8125rem] hover:bg-secondary/60">
                          <span className="truncate">{list.slice(0, 3).join(", ")}{list.length > 3 ? ` and ${list.length - 3} more` : ""}</span>
                          <span className="shrink-0 text-muted-foreground">{when(r.fetched_at)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
          <section className="flex min-w-0 flex-col gap-3">
            {subject ? <Results subject={subject} navigate={navigate} onFetched={reload} /> : (
              <p className="pt-8 text-center text-[0.8125rem] text-muted-foreground">Paste domains to see each one's link strength, referring domains, organic keywords and traffic side by side.</p>
            )}
          </section>
        </div>
      </PageBody>
    </>
  );
}

function Results({ subject, navigate, onFetched }: { subject: string; navigate: Navigate; onFetched: () => void }) {
  const { view, set, sortBy } = useView({ sort: "traffic", dir: "desc" });
  const state = useReport<BatchRow, null>({ kind: "batch", subject }, view, { auto: false });
  const a = state.answer;
  useEffect(() => {
    if (a?.report) onFetched();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a?.report?.id]);
  // A batch the person just asked for runs at once below the confirm threshold, otherwise after the question.
  useEffect(() => {
    if (a && !a.report && !state.fetching && !state.failure) void state.fetchNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a?.report, a?.estimate]);
  const columns: Column<BatchRow>[] = [
    { key: "domain", label: "Domain", sortable: true, render: (r) => <span className="font-medium">{r.domain}</span> },
    { key: "rank", label: "Domain rank", numeric: true, sortable: true, render: (r) => n(r.rank) },
    { key: "referring_domains", label: "Referring domains", numeric: true, sortable: true, render: (r) => n(r.referring_domains) },
    { key: "keywords", label: "Organic keywords", numeric: true, sortable: true, render: (r) => n(r.keywords) },
    { key: "traffic", label: "Organic traffic", numeric: true, sortable: true, render: (r) => n(r.traffic) },
    { key: "paid_keywords", label: "Paid keywords", numeric: true, sortable: true, render: (r) => n(r.paid_keywords) },
  ];
  return (
    <ReportGate state={state}>
      {(r) => (
        <>
          <Table columns={columns} rows={r.rows} rowKey={(x) => x.domain} sort={view.sort} dir={view.dir} onSort={sortBy} onRow={(x) => navigate(link("/site", { target: x.domain }))} />
          <Pager page={r.page} limit={r.limit} total={r.total} onPage={(page) => set({ page })} />
        </>
      )}
    </ReportGate>
  );
}
