import { useEffect, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate, type Route } from "@/hooks/use-router";
import { compact, full, money, pathOf, usd, when } from "@/lib/format";
import { monthName, TrendChart, type TrendSeries } from "@/components/charts";
import { ReportGate, useDebounced, useReport, useView } from "@/components/report";
import { MarketPicker } from "@/components/market";
import { AddToListBar, useSelection } from "@/components/lists";
import {
  Chip, Difficulty, EmptyState, Filter, Intent, MetricStrip, n, Out, PageBody, PageHeader, Pager, Panel, Pill, ShareRows, SubjectForm, SubNav, Table, Tile, Toolbar, type Column,
} from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import type { KeywordRow, OverviewSummary, ProjectCard, Row } from "@/types";

type SiteRoute = Extract<Route, { name: "site" }>;

const REPORTS: { id: string; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "organic-keywords", label: "Organic keywords" },
  { id: "top-pages", label: "Top pages" },
  { id: "competitors", label: "Competitors" },
  { id: "content-gap", label: "Content gap" },
  { id: "backlinks", label: "Backlinks" },
  { id: "broken-backlinks", label: "Broken backlinks" },
  { id: "referring-domains", label: "Referring domains" },
  { id: "anchors", label: "Anchors" },
  { id: "link-intersect", label: "Link intersect" },
];

const ROWS = [
  { value: "100", label: "100 rows" },
  { value: "500", label: "500 rows" },
  { value: "1000", label: "1,000 rows" },
];

export function SiteExplorerPage({ route, navigate }: { route: SiteRoute; navigate: Navigate }) {
  const go = (patch: Partial<{ target: string; report: string; loc: number; lang: string; c: string }>) =>
    navigate(
      link("/site", {
        target: patch.target ?? route.target,
        report: (patch.report ?? route.report) === "overview" ? undefined : patch.report ?? route.report,
        loc: patch.loc ?? route.loc,
        lang: patch.lang ?? route.lang,
        c: patch.c ?? (route.competitors.join(",") || undefined),
      }),
    );
  const target = route.target;

  return (
    <>
      <PageHeader title="Site explorer" meta={target}>
        <SubjectForm value={target ?? ""} placeholder="Any domain, e.g. example.com" label="Domain" onSubmit={(v) => go({ target: v.replace(/^https?:\/\//, "").replace(/\/.*$/, ""), report: route.report })} />
        <MarketPicker loc={route.loc} lang={route.lang} onChange={(loc, lang) => go({ loc, lang })} />
      </PageHeader>
      {!target ? (
        <Start navigate={navigate} />
      ) : (
        <>
          <SubNav items={REPORTS} active={route.report} onPick={(id) => go({ report: id })} />
          <PageBody key={`${target}|${route.report}|${route.loc}|${route.lang}`}>
            <Report route={route} target={target} navigate={navigate} setCompetitors={(c) => go({ c: c.join(",") })} />
          </PageBody>
        </>
      )}
    </>
  );
}

function Start({ navigate }: { navigate: Navigate }) {
  const { data } = useLoad<{ items: { id: string; subject: string; fetched_at: string }[] }>("/api/saved-reports?kind=overview&limit=30");
  const seen = [...new Map((data?.items ?? []).map((r) => [r.subject, r])).values()];
  return (
    <PageBody>
      {!seen.length ? (
        <EmptyState title="Look up any site" detail="Type a domain above to see its search traffic, the keywords and pages that bring it, its competitors and every site that links to it." />
      ) : (
        <Panel title="Sites you looked up" hint="Opening a saved report is free.">
          <ul className="flex flex-col">
            {seen.map((r) => (
              <li key={r.id} className="border-b border-rule last:border-0">
                <button type="button" onClick={() => navigate(link("/site", { target: r.subject }))} className="flex h-8 w-full items-center justify-between gap-3 text-left hover:bg-secondary/60">
                  <span className="truncate font-medium">{r.subject}</span>
                  <span className="shrink-0 text-[0.8125rem] text-muted-foreground">{when(r.fetched_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </PageBody>
  );
}

function Report({ route, target, navigate, setCompetitors }: { route: SiteRoute; target: string; navigate: Navigate; setCompetitors: (c: string[]) => void }) {
  const market = { loc: route.loc, lang: route.lang };
  switch (route.report) {
    case "organic-keywords":
      return <OrganicKeywords target={target} market={market} navigate={navigate} />;
    case "top-pages":
      return <TopPages target={target} market={market} />;
    case "competitors":
      return <Competitors target={target} market={market} navigate={navigate} />;
    case "content-gap":
      return <WithCompetitors target={target} list={route.competitors} setList={setCompetitors} max={5} what="keywords they rank for and you don't">
        {(c) => <ContentGap target={target} competitors={c} market={market} navigate={navigate} />}
      </WithCompetitors>;
    case "backlinks":
      return <Backlinks target={target} broken={false} />;
    case "broken-backlinks":
      return <Backlinks target={target} broken />;
    case "referring-domains":
      return <ReferringDomains target={target} navigate={navigate} />;
    case "anchors":
      return <Anchors target={target} />;
    case "link-intersect":
      return <WithCompetitors target={target} list={route.competitors} setList={setCompetitors} max={20} what="sites that link to them and not to you">
        {(c) => <LinkIntersect target={target} competitors={c} navigate={navigate} />}
      </WithCompetitors>;
    default:
      return <Overview target={target} market={market} navigate={navigate} />;
  }
}

type Market = { loc?: number; lang?: string };

// ── Overview ───────────────────────────────────────────────────────

function Overview({ target, market, navigate }: { target: string; market: Market; navigate: Navigate }) {
  const { view } = useView();
  const state = useReport<Row, OverviewSummary>({ kind: "overview", subject: target, ...market }, view);
  return (
    <ReportGate state={state}>
      {({ report }) => {
        const o = report.summary.organic;
        const b = report.summary.backlinks;
        return (
          <>
            <div className="flex flex-col gap-4">
            <MetricStrip>
              <Tile bare label="Domain rank" value={compact(b?.rank)} hint="DataForSEO's link strength score, 0 to 1,000" />
              <Tile bare label="Referring domains" value={compact(b?.referring_domains)} />
              <Tile bare label="Backlinks" value={compact(b?.backlinks)} />
              <Tile bare label="Organic keywords" value={compact(o?.keywords)} hint="Keywords this site ranks for in the top 100 on Google" />
              <Tile bare label="Organic traffic" value={compact(o?.traffic)} hint="Estimated monthly visits from Google search" />
              <Tile bare label="Traffic value" value={money(o?.value)} hint="What that traffic would cost as Google ads, per month" />
            </MetricStrip>
            {report.summary.backlinks_note && <p className="text-[0.8125rem] text-muted-foreground">{report.summary.backlinks_note}</p>}
            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="Keyword positions" hint="How many keywords sit in each band of Google's results">
                {o ? (
                  <ShareRows rows={Object.entries(o.bands).map(([label, value]) => ({ label: `Positions ${label.replace("-", "–")}`, value: value ?? 0 }))} format={(v) => full(v)} />
                ) : (
                  <p className="text-[0.8125rem] text-muted-foreground">No organic keywords in this market.</p>
                )}
                {o && (
                  <div className="flex flex-wrap gap-2 text-[0.8125rem]">
                    <Chip>New {full(o.new)}</Chip>
                    <Chip>Up {full(o.up)}</Chip>
                    <Chip>Down {full(o.down)}</Chip>
                    <Chip>Lost {full(o.lost)}</Chip>
                  </div>
                )}
              </Panel>
              <History target={target} market={market} />
            </div>
            {b && (
              <Panel title="Links">
                <div className="flex flex-wrap gap-2">
                  <Chip>Nofollow domains {full(b.referring_domains_nofollow)}</Chip>
                  <Chip>Referring IPs {full(b.referring_ips)}</Chip>
                  <button type="button" onClick={() => navigate(link("/site", { target, report: "broken-backlinks" }))}>
                    <Pill tone={b.broken_backlinks ? "warning" : "slate"}>Broken backlinks {full(b.broken_backlinks)}</Pill>
                  </button>
                  <Chip>Spam score {b.spam_score ?? "–"}</Chip>
                  {b.first_seen && <Chip>First link seen {when(b.first_seen)}</Chip>}
                </div>
              </Panel>
            )}
            </div>
          </>
        );
      }}
    </ReportGate>
  );
}

type MonthRow = { month: string; traffic: number | null; keywords: number | null; value: number | null };

// A measure ticked on its own is orange. Ticked together, each has its own
// colour, and traffic keeps orange: orange, blue and magenta stay apart for
// colour-blind readers in both modes (checked 2026-12-25).
const ALONE = { color: "text-cat-4-solid", swatch: "bg-cat-4-solid" };
const SERIES = [
  { id: "traffic", label: "Traffic", hint: "Estimated monthly visits from Google", color: "text-cat-4-solid", swatch: "bg-cat-4-solid" },
  { id: "value", label: "Value", hint: "What that traffic would cost as Google ads", color: "text-cat-0-solid", swatch: "bg-cat-0-solid" },
  { id: "keywords", label: "Keywords", hint: "Keywords ranking in Google's top 100", color: "text-cat-2-solid", swatch: "bg-cat-2-solid" },
] as const;
type SeriesId = (typeof SERIES)[number]["id"];

function History({ target, market }: { target: string; market: Market }) {
  const { view } = useView({ limit: 24 });
  const state = useReport<MonthRow, null>({ kind: "history", subject: target, ...market }, view, { auto: false });
  const [on, setOn] = useState<SeriesId[]>(["traffic"]);
  const [table, setTable] = useState(false);
  const a = state.answer;
  const hint = on.length === 1 ? SERIES.find((x) => x.id === on[0])?.hint : "Estimated from Google's results each month";
  // One measure always stays on; the order follows SERIES so colours and axes never swap.
  const flip = (id: SeriesId) => setOn((cur) => (cur.includes(id) ? (cur.length > 1 ? cur.filter((x) => x !== id) : cur) : SERIES.map((x) => x.id).filter((x) => x === id || cur.includes(x))));
  const paint = (id: SeriesId) => (on.length === 1 ? ALONE : SERIES.find((x) => x.id === id)!);
  const toggles = (
    <div role="group" aria-label="Measures shown" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
      {SERIES.map((x) => {
        const ticked = on.includes(x.id);
        return (
          <button
            key={x.id}
            type="button"
            role="checkbox"
            aria-checked={ticked}
            onClick={() => flip(x.id)}
            className="group inline-flex h-7 items-center gap-1.5 rounded-sm text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={cn(
                "inline-flex size-4 items-center justify-center rounded-[0.25rem] text-white transition-colors",
                ticked ? paint(x.id).swatch : "border border-border bg-card group-hover:border-muted-foreground",
              )}
              aria-hidden
            >
              {ticked && <Check className="size-3" strokeWidth={3} />}
            </span>
            <span className={ticked ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}>{x.label}</span>
          </button>
        );
      })}
    </div>
  );
  return (
    <Panel title="Organic performance" hint={hint} action={toggles}>
      {a && !a.report && !state.fetching ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-[0.8125rem] text-muted-foreground">The month-by-month history is a separate request.</p>
          <Button variant="secondary" onClick={() => void state.fetchNow({ ask: true })}>
            Load history · {usd(a.estimate ?? 0)}
          </Button>
        </div>
      ) : (
        <ReportGate state={state}>
          {({ rows }) => {
            const months = rows.map((r) => r.month);
            const tick = (v: number) => compact(v).replace(/\.0(?=[KMB])/, "");
            const pick = paint;
            const series: TrendSeries[] = [
              { key: "traffic", label: "Traffic", values: rows.map((r) => r.traffic), format: full, tick, color: pick("traffic").color, swatch: pick("traffic").swatch },
              { key: "value", label: "Value", values: rows.map((r) => r.value), format: money, tick: (v) => `$${tick(v)}`, color: pick("value").color, swatch: pick("value").swatch },
              { key: "keywords", label: "Keywords", values: rows.map((r) => r.keywords), format: full, tick, color: pick("keywords").color, swatch: pick("keywords").swatch },
            ];
            const figures = series.filter((x) => on.includes(x.key as SeriesId)).map((s) => {
              const known = s.values.map((v, i) => [v, i] as const).filter((p): p is readonly [number, number] => p[0] !== null);
              const last = known.at(-1);
              const first = known[0];
              return { s, last, first, change: last && first && last !== first ? last[0] - first[0] : null };
            });
            const newest = figures.map((f) => f.last?.[1] ?? -1).reduce((m, i) => Math.max(m, i), -1);
            const since = figures.map((f) => f.first?.[1] ?? Infinity).reduce((m, i) => Math.min(m, i), Infinity);
            return (
              <>
                <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                  {figures.map(({ s, last, change }) => (
                    <div key={s.key} className="flex items-baseline gap-2">
                      {figures.length > 1 && <span className={cn("h-0.5 w-3 self-center rounded-full", s.swatch)} aria-hidden />}
                      <span className="text-xl font-semibold tracking-[-0.01em]">{last ? s.format(last[0]) : "–"}</span>
                      {figures.length > 1 && <span className="text-[0.8125rem] text-muted-foreground">{s.label}</span>}
                      {change !== null && (
                        <span className={cn("tabular inline-flex items-center gap-0.5 text-[0.8125rem]", change > 0 ? "text-success" : change < 0 ? "text-destructive" : "text-muted-foreground")}>
                          {change > 0 ? <ArrowUp className="size-3" aria-hidden /> : change < 0 ? <ArrowDown className="size-3" aria-hidden /> : null}
                          {change === 0 ? "No change" : s.format(Math.abs(change))}
                        </span>
                      )}
                    </div>
                  ))}
                  {newest >= 0 && (
                    <span className="text-[0.8125rem] text-muted-foreground">
                      {monthName(months[newest])}{Number.isFinite(since) && since < newest ? `, change since ${monthName(months[since])}` : ""}
                    </span>
                  )}
                </div>
                {table ? (
                  <div className="max-h-[220px] overflow-auto">
                    <table className="w-full text-[0.8125rem]">
                      <thead className="text-left text-muted-foreground">
                        <tr><th className="py-1 font-medium">Month</th>{series.map((x) => <th key={x.key} className="py-1 text-right font-medium">{x.label}</th>)}</tr>
                      </thead>
                      <tbody>
                        {months.map((m, i) => (
                          <tr key={m} className="border-t border-rule">
                            <td className="py-1">{monthName(m)}</td>
                            {series.map((x) => <td key={x.key} className="py-1 text-right tabular-nums">{x.values[i] === null ? "–" : x.format(x.values[i] as number)}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <TrendChart months={months} series={series} active={on} />
                )}
                <button type="button" onClick={() => setTable((t) => !t)} className="self-start text-[0.8125rem] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                  {table ? "Show as chart" : "Show as table"}
                </button>
              </>
            );
          }}
        </ReportGate>
      )}
    </Panel>
  );
}

// ── Keyword and page tables ────────────────────────────────────────

interface Ranked extends KeywordRow {
  position: number | null;
  change: "new" | "up" | "down" | null;
  url: string | null;
  traffic: number | null;
  value: number | null;
  features: string[];
}

const INTENTS = [
  { value: "", label: "Any intent" },
  { value: "informational", label: "Informational" },
  { value: "commercial", label: "Commercial" },
  { value: "transactional", label: "Transactional" },
  { value: "navigational", label: "Navigational" },
];

function OrganicKeywords({ target, market, navigate }: { target: string; market: Market; navigate: Navigate }) {
  const { view, set, sortBy } = useView({ sort: "traffic", dir: "desc" });
  const [rows, setRows] = useState("100");
  const [text, setText] = useState("");
  const search = useDebounced(text);
  useEffect(() => set({ search: search || undefined }), [search, set]);
  const state = useReport<Ranked, null>({ kind: "organic-keywords", subject: target, ...market, rows: Number(rows) }, view);
  const sel = useSelection(state.answer?.report?.id);
  const open = (k: string) => navigate(link("/keywords", { q: k, loc: market.loc, lang: market.lang }));
  const columns: Column<Ranked>[] = [
    { key: "keyword", label: "Keyword", sortable: true, render: (r) => <span className="font-medium">{r.keyword}</span> },
    { key: "intent", label: "Intent", render: (r) => <Intent value={r.intent} /> },
    { key: "position", label: "Position", numeric: true, sortable: true, render: (r) => (
      <span className="inline-flex items-center gap-1.5">{r.change === "new" && <Pill tone="info">New</Pill>}{r.position ?? "–"}</span>
    ) },
    { key: "volume", label: "Volume", numeric: true, sortable: true, render: (r) => n(r.volume) },
    { key: "kd", label: "KD", numeric: true, sortable: true, render: (r) => <Difficulty kd={r.kd} /> },
    { key: "cpc", label: "CPC", numeric: true, sortable: true, render: (r) => money(r.cpc) },
    { key: "traffic", label: "Traffic", numeric: true, sortable: true, render: (r) => n(r.traffic) },
    { key: "url", label: "URL", className: "max-w-[18rem]", render: (r) => (r.url ? <Out href={r.url} className="text-muted-foreground">{pathOf(r.url)}</Out> : "–") },
  ];
  return (
    <>
      <Toolbar
        right={<Select label="Rows to fetch" options={ROWS} value={rows} onChange={setRows} />}
      >
        <Filter value={text} onChange={setText} placeholder="Filter keywords" />
        <Select label="Intent" options={INTENTS} value={view.intent ?? ""} onChange={(v) => set({ intent: v || undefined })} />
      </Toolbar>
      <ReportGate state={state} emptyRows="This site ranks for no keywords in this market.">
        {(a) => (
          <>
            <AddToListBar report={a.report} picked={sel.picked} clear={sel.clear} navigate={navigate}>
              {a.report.available !== null ? `Top ${full(a.report.rows_saved)} of ${full(a.report.available)} keywords by traffic` : `${full(a.total)} keywords`}
              {view.search || view.intent ? ` · ${full(a.total)} match` : ""}
            </AddToListBar>
            <Table columns={columns} rows={a.rows} rowKey={(r) => r.keyword} sort={view.sort} dir={view.dir} onSort={sortBy} onRow={(r) => open(r.keyword)} empty={<EmptyState title="No keyword matches the filter" />}
              selected={sel.picked} onSelect={sel.select} />
            <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
          </>
        )}
      </ReportGate>
    </>
  );
}

interface PageRow { url: string; path: string; traffic: number | null; keywords: number | null; top3: number | null; value: number | null }
interface Folder { folder: string; pages: number; traffic: number; keywords: number }

function TopPages({ target, market }: { target: string; market: Market }) {
  const { view, set, sortBy } = useView({ sort: "traffic", dir: "desc" });
  const [text, setText] = useState("");
  const search = useDebounced(text);
  useEffect(() => set({ search: search || undefined }), [search, set]);
  const state = useReport<PageRow, { structure: Folder[] }>({ kind: "top-pages", subject: target, ...market }, view);
  const columns: Column<PageRow>[] = [
    { key: "path", label: "Page", className: "max-w-[28rem]", render: (r) => <Out href={r.url} className="font-medium">{r.path}</Out> },
    { key: "traffic", label: "Traffic", numeric: true, sortable: true, render: (r) => n(r.traffic) },
    { key: "keywords", label: "Keywords", numeric: true, sortable: true, render: (r) => n(r.keywords) },
    { key: "top3", label: "In top 3", numeric: true, sortable: true, render: (r) => n(r.top3) },
    { key: "value", label: "Value", numeric: true, sortable: true, render: (r) => money(r.value) },
  ];
  return (
    <ReportGate state={state} emptyRows="No page of this site ranks in this market.">
      {(a) => (
        <div className="grid gap-4 xl:grid-cols-[1fr_18rem]">
          <div className="flex min-w-0 flex-col gap-3">
            <Toolbar right={a.report.available !== null ? `Top ${full(a.report.rows_saved)} of ${full(a.report.available)} pages` : undefined}>
              <Filter value={text} onChange={setText} placeholder="Filter pages" />
            </Toolbar>
            <Table columns={columns} rows={a.rows} rowKey={(r) => r.url} sort={view.sort} dir={view.dir} onSort={sortBy} empty={<EmptyState title="No page matches the filter" />} />
            <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
          </div>
          <Panel title="Site structure" hint="Traffic by top folder, from the pages above">
            <ul className="flex flex-col text-[0.8125rem]">
              {a.report.summary.structure.map((f) => (
                <li key={f.folder} className="flex h-8 items-center justify-between gap-3 border-b border-rule last:border-0">
                  <button type="button" onClick={() => setText(f.folder === "/" ? "" : f.folder)} className="truncate text-left hover:underline">{f.folder}</button>
                  <span className="tabular shrink-0 text-muted-foreground">{compact(f.traffic)} · {f.pages} pages</span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      )}
    </ReportGate>
  );
}

interface CompetitorRow { domain: string; common: number | null; avg_position: number | null; keywords: number | null; traffic: number | null }

function Competitors({ target, market, navigate }: { target: string; market: Market; navigate: Navigate }) {
  const { view, set, sortBy } = useView({ sort: "common", dir: "desc" });
  const state = useReport<CompetitorRow, null>({ kind: "competitors", subject: target, ...market }, view);
  const columns: Column<CompetitorRow>[] = [
    { key: "domain", label: "Competitor", render: (r) => <span className="font-medium">{r.domain}</span> },
    { key: "common", label: "Common keywords", numeric: true, sortable: true, render: (r) => n(r.common) },
    { key: "avg_position", label: "Avg. position", numeric: true, sortable: true, render: (r) => (r.avg_position === null ? "–" : r.avg_position.toFixed(1)) },
    { key: "keywords", label: "Their keywords", numeric: true, sortable: true, render: (r) => n(r.keywords) },
    { key: "traffic", label: "Their traffic", numeric: true, sortable: true, render: (r) => n(r.traffic) },
  ];
  return (
    <ReportGate state={state} emptyRows="No site shares this site's keywords in this market.">
      {(a) => (
        <>
          <p className="text-[0.8125rem] text-muted-foreground">Sites that rank for the most of the same keywords. Open one to explore it.</p>
          <Table columns={columns} rows={a.rows} rowKey={(r) => r.domain} sort={view.sort} dir={view.dir} onSort={sortBy}
            onRow={(r) => navigate(link("/site", { target: r.domain, loc: market.loc, lang: market.lang }))} />
          <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
        </>
      )}
    </ReportGate>
  );
}

/** Content gap and link intersect compare against competitors: pick them first, prefilled from the site's project. */
function WithCompetitors({ target, list, setList, max, what, children }: { target: string; list: string[]; setList: (c: string[]) => void; max: number; what: string; children: (c: string[]) => ReactNode }) {
  const { data } = useLoad<{ projects: ProjectCard[] }>("/api/projects?limit=100");
  const project = data?.projects.find((p) => p.domain === target);
  const [draft, setDraft] = useState("");
  useEffect(() => {
    if (!list.length && project?.competitors.length) setList(project.competitors.slice(0, max).map((c) => c.domain));
  }, [list.length, project, max, setList]);
  return (
    <>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const next = [...new Set([...list, ...draft.split(/[\s,]+/).map((d) => d.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter((d) => d && d !== target)])].slice(0, max);
          setDraft("");
          setList(next);
        }}
      >
        <span className="text-[0.8125rem] text-muted-foreground">Compare with</span>
        {list.map((d) => (
          <button key={d} type="button" onClick={() => setList(list.filter((x) => x !== d))} aria-label={`Remove ${d}`}>
            <Chip className="hover:bg-border">{d} ×</Chip>
          </button>
        ))}
        {list.length < max && (
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a competitor, e.g. rival.com" aria-label="Add a competitor"
            className="h-7 w-56 rounded-sm bg-card px-2.5 shadow-edge text-[0.8125rem] outline-none placeholder:text-faint focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring" />
        )}
      </form>
      {list.length ? children(list) : <EmptyState title={`Add a competitor to see the ${what}`} detail="The Competitors report lists the sites that share most of this site's keywords." />}
    </>
  );
}

interface GapRow extends KeywordRow { positions: Record<string, number | null>; competitors: number }

function ContentGap({ target, competitors, market, navigate }: { target: string; competitors: string[]; market: Market; navigate: Navigate }) {
  const { view, set, sortBy } = useView({ sort: "volume", dir: "desc" });
  const state = useReport<GapRow, { competitors: string[] }>({ kind: "content-gap", subject: target, competitors, ...market }, view);
  const sel = useSelection(state.answer?.report?.id);
  const columns: Column<GapRow>[] = [
    { key: "keyword", label: "Keyword", sortable: true, render: (r) => <span className="font-medium">{r.keyword}</span> },
    { key: "intent", label: "Intent", render: (r) => <Intent value={r.intent} /> },
    { key: "volume", label: "Volume", numeric: true, sortable: true, render: (r) => n(r.volume) },
    { key: "kd", label: "KD", numeric: true, sortable: true, render: (r) => <Difficulty kd={r.kd} /> },
    ...competitors.map((c) => ({ key: `c:${c}`, label: c, numeric: true, className: "max-w-[9rem]", render: (r: GapRow) => r.positions[c] ?? <span className="text-faint">–</span> })),
    { key: "competitors", label: "Rivals ranking", numeric: true, sortable: true, render: (r) => r.competitors },
  ];
  return (
    <ReportGate state={state} emptyRows="No gap: these competitors rank in the top 20 for nothing you don't.">
      {(a) => (
        <>
          <AddToListBar report={a.report} picked={sel.picked} clear={sel.clear} navigate={navigate}>
            Keywords where a competitor is in Google's top 20 and {target} is not, with each competitor's position.
          </AddToListBar>
          <Table columns={columns} rows={a.rows} rowKey={(r) => r.keyword} sort={view.sort} dir={view.dir} onSort={sortBy}
            onRow={(r) => navigate(link("/keywords", { q: r.keyword, loc: market.loc, lang: market.lang }))} selected={sel.picked} onSelect={sel.select} />
          <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
        </>
      )}
    </ReportGate>
  );
}

// ── Links ──────────────────────────────────────────────────────────

interface LinkRow {
  from_url: string; from_domain: string; from_title: string | null; domain_rank: number | null; page_rank: number | null;
  anchor: string | null; to_url: string; to_status: number | null; dofollow: boolean; type: string | null; first_seen: string | null;
}

function Backlinks({ target, broken }: { target: string; broken: boolean }) {
  const { view, set } = useView();
  const state = useReport<LinkRow, null>({ kind: "backlinks", subject: target, broken: broken || undefined }, view);
  const columns: Column<LinkRow>[] = [
    { key: "from", label: "Referring page", className: "max-w-[24rem]", render: (r) => (
      <span className="flex min-w-0 flex-col leading-4">
        <span className="truncate font-medium">{r.from_title || r.from_domain}</span>
        <Out href={r.from_url} className="truncate text-[0.75rem] text-muted-foreground">{r.from_url}</Out>
      </span>
    ) },
    { key: "domain_rank", label: "Domain rank", numeric: true, render: (r) => n(r.domain_rank) },
    { key: "anchor", label: "Anchor and target", className: "max-w-[20rem]", render: (r) => (
      <span className="flex min-w-0 flex-col leading-4">
        <span className="truncate">{r.anchor || <span className="text-faint">{r.type ?? "no text"}</span>}</span>
        <span className="truncate text-[0.75rem] text-muted-foreground">{pathOf(r.to_url)}{broken && r.to_status ? ` · ${r.to_status}` : ""}</span>
      </span>
    ) },
    { key: "follow", label: "", render: (r) => (r.dofollow ? <Chip>Follow</Chip> : <span className="text-[0.75rem] text-muted-foreground">Nofollow</span>) },
    { key: "first_seen", label: "First seen", numeric: true, render: (r) => when(r.first_seen) },
  ];
  return (
    <ReportGate state={state} emptyRows={broken ? "No broken backlinks: every link to this site lands on a working page." : "No live backlinks found for this site."}>
      {(a) => (
        <>
          <p className="text-[0.8125rem] text-muted-foreground">
            {broken
              ? "Links to pages of this site that no longer work. Redirect each target, or ask the linking site to update the link."
              : "One link per referring domain, strongest first."}
            {a.report.available !== null && ` ${full(a.report.rows_saved)} of ${full(a.report.available)}.`}
          </p>
          <Table columns={columns} rows={a.rows} rowKey={(r, i) => `${r.from_url}|${r.to_url}|${i}`} />
          <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
        </>
      )}
    </ReportGate>
  );
}

interface DomainRow { domain: string; rank: number | null; backlinks: number | null; dofollow_pages: number | null; first_seen: string | null; spam_score: number | null }

function ReferringDomains({ target, navigate }: { target: string; navigate: Navigate }) {
  const { view, set, sortBy } = useView({ sort: "rank", dir: "desc" });
  const state = useReport<DomainRow, null>({ kind: "referring-domains", subject: target }, view);
  const columns: Column<DomainRow>[] = [
    { key: "domain", label: "Domain", sortable: true, render: (r) => <span className="font-medium">{r.domain}</span> },
    { key: "rank", label: "Domain rank", numeric: true, sortable: true, render: (r) => n(r.rank) },
    { key: "backlinks", label: "Links to target", numeric: true, sortable: true, render: (r) => n(r.backlinks) },
    { key: "dofollow_pages", label: "Follow pages", numeric: true, sortable: true, render: (r) => n(r.dofollow_pages) },
    { key: "spam_score", label: "Spam score", numeric: true, sortable: true, render: (r) => r.spam_score ?? "–" },
    { key: "first_seen", label: "First seen", numeric: true, sortable: true, render: (r) => when(r.first_seen) },
  ];
  return (
    <ReportGate state={state} emptyRows="No site links here yet.">
      {(a) => (
        <>
          {a.report.available !== null && <p className="text-[0.8125rem] text-muted-foreground">Strongest {full(a.report.rows_saved)} of {full(a.report.available)} referring domains.</p>}
          <Table columns={columns} rows={a.rows} rowKey={(r) => r.domain} sort={view.sort} dir={view.dir} onSort={sortBy} onRow={(r) => navigate(link("/site", { target: r.domain }))} />
          <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
        </>
      )}
    </ReportGate>
  );
}

interface AnchorRow { anchor: string; referring_domains: number | null; backlinks: number | null; dofollow_domains: number | null; first_seen: string | null }

function Anchors({ target }: { target: string }) {
  const { view, set, sortBy } = useView({ sort: "referring_domains", dir: "desc" });
  const state = useReport<AnchorRow, null>({ kind: "anchors", subject: target }, view);
  const columns: Column<AnchorRow>[] = [
    { key: "anchor", label: "Anchor text", sortable: true, render: (r) => r.anchor || <span className="text-faint">(no text)</span> },
    { key: "referring_domains", label: "Referring domains", numeric: true, sortable: true, render: (r) => n(r.referring_domains) },
    { key: "dofollow_domains", label: "Follow domains", numeric: true, sortable: true, render: (r) => n(r.dofollow_domains) },
    { key: "backlinks", label: "Backlinks", numeric: true, sortable: true, render: (r) => n(r.backlinks) },
    { key: "first_seen", label: "First seen", numeric: true, sortable: true, render: (r) => when(r.first_seen) },
  ];
  return (
    <ReportGate state={state} emptyRows="No anchors: no site links here yet.">
      {(a) => (
        <>
          <Table columns={columns} rows={a.rows} rowKey={(r, i) => `${r.anchor}|${i}`} sort={view.sort} dir={view.dir} onSort={sortBy} />
          <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
        </>
      )}
    </ReportGate>
  );
}

interface IntersectRow { domain: string; rank: number | null; links: Record<string, number | null>; competitors: number }

function LinkIntersect({ target, competitors, navigate }: { target: string; competitors: string[]; navigate: Navigate }) {
  const { view, set, sortBy } = useView({ sort: "competitors", dir: "desc" });
  const state = useReport<IntersectRow, { competitors: string[] }>({ kind: "link-intersect", subject: target, competitors }, view);
  const columns: Column<IntersectRow>[] = [
    { key: "domain", label: "Linking site", sortable: true, render: (r) => <span className="font-medium">{r.domain}</span> },
    { key: "rank", label: "Domain rank", numeric: true, sortable: true, render: (r) => n(r.rank) },
    ...competitors.map((c) => ({ key: `c:${c}`, label: c, numeric: true, className: "max-w-[9rem]", render: (r: IntersectRow) => (r.links[c] ? n(r.links[c]) : <span className="text-faint">–</span>) })),
    { key: "competitors", label: "Rivals linked", numeric: true, sortable: true, render: (r) => r.competitors },
  ];
  return (
    <ReportGate state={state} emptyRows="No site links to these competitors and not to you.">
      {(a) => (
        <>
          <p className="text-[0.8125rem] text-muted-foreground">Sites that link to your competitors but not to {target}: the likeliest to link to you too.</p>
          <Table columns={columns} rows={a.rows} rowKey={(r) => r.domain} sort={view.sort} dir={view.dir} onSort={sortBy} onRow={(r) => navigate(link("/site", { target: r.domain }))} />
          <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
        </>
      )}
    </ReportGate>
  );
}

