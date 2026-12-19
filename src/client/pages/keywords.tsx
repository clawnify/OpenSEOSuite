import { useEffect, useState } from "react";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate, type Route } from "@/hooks/use-router";
import { compact, full, kdLabel, money, pathOf, when } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Bars } from "@/components/charts";
import { ReportGate, useDebounced, useReport, useView } from "@/components/report";
import { MarketPicker } from "@/components/market";
import {
  Chip, Difficulty, EmptyState, Filter, Intent, n, Out, PageBody, PageHeader, Pager, SectionTitle, SubjectForm, SubNav, Table, Tile, Tiles, Toolbar, type Column,
} from "@/components/shared";
import { Select } from "@/components/ui/select";
import type { KeywordRow, KeywordSummary } from "@/types";

type KwRoute = Extract<Route, { name: "keywords" }>;

const REPORTS = [
  { id: "overview", label: "Overview" },
  { id: "matching", label: "Matching terms" },
  { id: "questions", label: "Questions" },
  { id: "related", label: "Related terms" },
  { id: "ideas", label: "Ideas" },
  { id: "clusters", label: "Clusters" },
];

const INTENTS = [
  { value: "", label: "Any intent" },
  { value: "informational", label: "Informational" },
  { value: "commercial", label: "Commercial" },
  { value: "transactional", label: "Transactional" },
  { value: "navigational", label: "Navigational" },
];

const ROWS = [
  { value: "100", label: "100 rows" },
  { value: "500", label: "500 rows" },
  { value: "1000", label: "1,000 rows" },
];

const FEATURE: Record<string, string> = {
  ai_overview: "AI overview", people_also_ask: "People also ask", featured_snippet: "Featured snippet", local_pack: "Local pack", video: "Videos",
  images: "Images", top_stories: "Top stories", shopping: "Shopping", knowledge_graph: "Knowledge panel", perspectives: "Perspectives",
  discussions_and_forums: "Discussions", related_searches: "Related searches", paid: "Ads", twitter: "X posts", answer_box: "Answer box",
};
const featureLabel = (f: string) => FEATURE[f] ?? f.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function KeywordsPage({ route, navigate }: { route: KwRoute; navigate: Navigate }) {
  const go = (patch: Partial<{ q: string; report: string; loc: number; lang: string }>) =>
    navigate(
      link("/keywords", {
        q: patch.q ?? route.q,
        report: (patch.report ?? route.report) === "overview" ? undefined : patch.report ?? route.report,
        loc: patch.loc ?? route.loc,
        lang: patch.lang ?? route.lang,
      }),
    );
  const q = route.q;
  const market = { loc: route.loc, lang: route.lang };
  return (
    <>
      <PageHeader title="Keywords explorer" meta={q}>
        <SubjectForm value={q ?? ""} placeholder="A keyword, e.g. crm for plumbers" label="Keyword" onSubmit={(v) => go({ q: v.toLowerCase(), report: route.report })} />
        <MarketPicker loc={route.loc} lang={route.lang} onChange={(loc, lang) => go({ loc, lang })} />
      </PageHeader>
      {!q ? (
        <Start navigate={navigate} />
      ) : (
        <>
          <SubNav items={REPORTS} active={route.report} onPick={(id) => go({ report: id })} />
          <PageBody key={`${q}|${route.report}|${route.loc}|${route.lang}`}>
            {route.report === "overview" ? (
              <Overview q={q} market={market} open={(k) => go({ q: k, report: "overview" })} navigate={navigate} />
            ) : route.report === "clusters" ? (
              <Clusters q={q} market={market} />
            ) : (
              <Ideas q={q} market={market} report={route.report} open={(k) => go({ q: k, report: "overview" })} />
            )}
          </PageBody>
        </>
      )}
    </>
  );
}

function Start({ navigate }: { navigate: Navigate }) {
  const { data } = useLoad<{ items: { id: string; subject: string; fetched_at: string }[] }>("/api/saved-reports?kind=keyword&limit=30");
  const seen = [...new Map((data?.items ?? []).map((r) => [r.subject, r])).values()];
  return (
    <PageBody>
      {!seen.length ? (
        <EmptyState title="Research a keyword" detail="Type a keyword above to see its monthly searches, how hard it is to rank for, who ranks now, and the related terms people search." />
      ) : (
        <section className="flex flex-col gap-3">
          <SectionTitle hint="Opening a saved report is free.">Keywords you looked up</SectionTitle>
          <ul className="flex flex-col">
            {seen.map((r) => (
              <li key={r.id} className="border-b border-rule last:border-0">
                <button type="button" onClick={() => navigate(link("/keywords", { q: r.subject }))} className="flex h-8 w-full items-center justify-between gap-3 text-left hover:bg-secondary/60">
                  <span className="truncate font-medium">{r.subject}</span>
                  <span className="shrink-0 text-[0.8125rem] text-muted-foreground">{when(r.fetched_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageBody>
  );
}

interface SerpRow { position: number; domain: string; url: string; title: string | null }

function Overview({ q, market, open, navigate }: { q: string; market: { loc?: number; lang?: string }; open: (k: string) => void; navigate: Navigate }) {
  const { view, set } = useView({ limit: 20 });
  const state = useReport<SerpRow, KeywordSummary>({ kind: "keyword", subject: q, ...market }, view);
  return (
    <ReportGate state={state}>
      {(a) => {
        const s = a.report.summary;
        const m = s.metrics;
        const months = (m?.monthly ?? []).slice(-12);
        return (
          <>
            {!m ? (
              <p className="text-[0.8125rem] text-muted-foreground">DataForSEO has no search volume for “{q}” in this market: almost nobody searches it, or it is spelled differently.</p>
            ) : (
              <Tiles className="md:grid-cols-3 xl:grid-cols-6">
                <Tile label="Monthly searches" value={compact(m.volume)} hint="Average over the last 12 months" />
                <Tile label={`Difficulty · ${kdLabel(m.kd)}`} value={m.kd ?? "–"} hint="How hard it is to reach Google's top 10, from 0 to 100" />
                <Tile label="Cost per click" value={money(m.cpc)} hint="What advertisers pay per click on Google ads" />
                <Tile label="Search intent" value={m.intent ? m.intent[0].toUpperCase() + m.intent.slice(1) : "–"} />
                <Tile label="Linking domains" value={compact(m.ref_domains)} hint="How many sites link to the average page in the top 10" />
                <Tile label="Year over year" value={m.trend === null ? "–" : `${m.trend > 0 ? "+" : ""}${m.trend}%`} />
              </Tiles>
            )}
            <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
              <section className="flex min-w-0 flex-col gap-3">
                <SectionTitle hint={s.checked_at ? `Google's results as of ${when(s.checked_at)}` : undefined}>Who ranks</SectionTitle>
                {s.serp_note && <p className="text-[0.8125rem] text-muted-foreground">Google's results page could not be read: {s.serp_note}</p>}
                {s.features.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {s.features.filter((f) => f !== "organic").map((f) => <Chip key={f}>{featureLabel(f)}</Chip>)}
                  </div>
                )}
                <Table<SerpRow>
                  columns={[
                    { key: "position", label: "#", numeric: true, className: "w-10", render: (r) => r.position },
                    { key: "page", label: "Page", className: "max-w-[32rem]", render: (r) => (
                      <span className="flex min-w-0 flex-col leading-4">
                        <Out href={r.url} className="truncate font-medium">{r.title || pathOf(r.url)}</Out>
                        <span className="truncate text-[0.75rem] text-muted-foreground">{r.domain}{pathOf(r.url) === "/" ? "" : pathOf(r.url)}</span>
                      </span>
                    ) },
                  ]}
                  rows={a.rows}
                  rowKey={(r) => `${r.position}|${r.url}`}
                  onRow={(r) => navigate(link("/site", { target: r.domain, loc: market.loc, lang: market.lang }))}
                  empty={<p className="text-[0.8125rem] text-muted-foreground">No results page saved for this keyword.</p>}
                />
                <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
              </section>
              <aside className="flex flex-col gap-6">
                {months.length > 0 && (
                  <section className="flex flex-col gap-3">
                    <SectionTitle>Searches by month</SectionTitle>
                    <Bars items={months.map((x) => ({ label: x.month, value: x.volume }))} format={(v) => full(v)} height={90} />
                  </section>
                )}
                {m && m.cluster !== q && (
                  <p className="text-[0.8125rem] text-muted-foreground">
                    Part of the <button type="button" className="font-medium text-foreground hover:underline" onClick={() => open(m.cluster)}>{m.cluster}</button> cluster: one page can rank for both.
                  </p>
                )}
              </aside>
            </div>
            {s.history.dates.length > 1 && <SerpHistory history={s.history} />}
          </>
        );
      }}
    </ReportGate>
  );
}

function SerpHistory({ history }: { history: KeywordSummary["history"] }) {
  const dates = history.dates;
  const rows = history.rows.slice(0, 15);
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle hint="Where each site stood on Google's results page at each snapshot DataForSEO keeps">Ranking history</SectionTitle>
      <Table
        columns={[
          { key: "domain", label: "Site", render: (r) => <span className="font-medium">{r.domain}</span> },
          ...dates.map((d, i) => ({
            key: d,
            label: new Date(d).toLocaleDateString(undefined, { month: "short", year: "2-digit" }),
            numeric: true,
            render: (r: (typeof rows)[number]) => {
              const p = r.positions[i];
              const before = i > 0 ? r.positions[i - 1] : null;
              return p === null ? <span className="text-faint">–</span> : <span className={cn(before !== null && p < before && "text-success", before !== null && p > before && "text-destructive")}>{p}</span>;
            },
          })),
        ]}
        rows={rows}
        rowKey={(r) => r.domain}
      />
    </section>
  );
}

interface Cluster { name: string; keywords: number; volume: number; kd: number | null }

function Ideas({ q, market, report, open }: { q: string; market: { loc?: number; lang?: string }; report: string; open: (k: string) => void }) {
  const source = report === "related" ? "related" : report === "ideas" ? "ideas" : "suggestions";
  const { view, set, sortBy } = useView({ sort: "volume", dir: "desc", questions: report === "questions" || undefined });
  const [rows, setRows] = useState("100");
  const [text, setText] = useState("");
  const search = useDebounced(text);
  useEffect(() => set({ search: search || undefined }), [search, set]);
  const state = useReport<KeywordRow, { clusters: Cluster[]; questions: number }>({ kind: "keyword-ideas", subject: q, ...market, source, rows: Number(rows) }, view);
  const columns: Column<KeywordRow>[] = [
    { key: "keyword", label: "Keyword", sortable: true, render: (r) => <span className="font-medium">{r.keyword}</span> },
    { key: "intent", label: "Intent", render: (r) => <Intent value={r.intent} /> },
    { key: "volume", label: "Volume", numeric: true, sortable: true, render: (r) => n(r.volume) },
    { key: "kd", label: "KD", numeric: true, sortable: true, render: (r) => <Difficulty kd={r.kd} /> },
    { key: "cpc", label: "CPC", numeric: true, sortable: true, render: (r) => money(r.cpc) },
    { key: "trend", label: "YoY", numeric: true, sortable: true, render: (r) => (r.trend === null ? "–" : `${r.trend > 0 ? "+" : ""}${r.trend}%`) },
    { key: "cluster", label: "Cluster", className: "max-w-[12rem] text-muted-foreground", render: (r) => r.cluster },
  ];
  const hint =
    source === "related" ? "What people also search, from Google's related searches two levels deep."
    : source === "ideas" ? "Keywords in the same topic, even without the words you typed."
    : report === "questions" ? "Questions that contain your keyword."
    : "Every search that contains your keyword.";
  return (
    <>
      <Toolbar right={<Select label="Rows to fetch" options={ROWS} value={rows} onChange={setRows} />}>
        <Filter value={text} onChange={setText} placeholder="Filter keywords" />
        <Select label="Intent" options={INTENTS} value={view.intent ?? ""} onChange={(v) => set({ intent: v || undefined })} />
        {view.cluster && (
          <button type="button" onClick={() => set({ cluster: undefined })} aria-label="Clear the cluster filter">
            <Chip className="hover:bg-border">Cluster: {view.cluster} ×</Chip>
          </button>
        )}
      </Toolbar>
      <ReportGate state={state} emptyRows="No keyword ideas in this market.">
        {(a) => (
          <>
            <p className="text-[0.8125rem] text-muted-foreground">
              {hint} {a.report.available !== null ? `${full(a.report.rows_saved)} of ${full(a.report.available)} by volume.` : ""}
              {(view.search || view.intent || view.cluster || view.questions) && ` ${full(a.total)} match.`}
            </p>
            <Table columns={columns} rows={a.rows} rowKey={(r) => r.keyword} sort={view.sort} dir={view.dir} onSort={sortBy} onRow={(r) => open(r.keyword)}
              empty={<EmptyState title={report === "questions" ? "No questions among these keywords" : "No keyword matches the filter"} />} />
            <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
          </>
        )}
      </ReportGate>
    </>
  );
}

function Clusters({ q, market }: { q: string; market: { loc?: number; lang?: string } }) {
  const { view } = useView({ limit: 1 });
  const [cluster, setCluster] = useState<string | null>(null);
  const state = useReport<KeywordRow, { clusters: Cluster[]; questions: number }>({ kind: "keyword-ideas", subject: q, ...market, source: "suggestions", rows: 100 }, view);
  if (cluster) return <ClusterKeywords q={q} market={market} cluster={cluster} back={() => setCluster(null)} />;
  return (
    <ReportGate state={state} emptyRows="No keywords to group in this market.">
      {(a) => (
        <>
          <p className="text-[0.8125rem] text-muted-foreground">Matching terms grouped by the topic Google treats them as: one page can usually rank for a whole cluster.</p>
          <Table<Cluster>
            columns={[
              { key: "name", label: "Cluster", render: (r) => <span className="font-medium">{r.name}</span> },
              { key: "keywords", label: "Keywords", numeric: true, render: (r) => r.keywords },
              { key: "volume", label: "Total volume", numeric: true, render: (r) => compact(r.volume) },
              { key: "kd", label: "Avg. KD", numeric: true, render: (r) => <Difficulty kd={r.kd} /> },
            ]}
            rows={a.report.summary.clusters}
            rowKey={(r) => r.name}
            onRow={(r) => setCluster(r.name)}
          />
        </>
      )}
    </ReportGate>
  );
}

function ClusterKeywords({ q, market, cluster, back }: { q: string; market: { loc?: number; lang?: string }; cluster: string; back: () => void }) {
  const { view, set, sortBy } = useView({ sort: "volume", dir: "desc", cluster });
  const state = useReport<KeywordRow, unknown>({ kind: "keyword-ideas", subject: q, ...market, source: "suggestions", rows: 100 }, view);
  return (
    <>
      <div className="flex items-center gap-2 text-[0.8125rem]">
        <button type="button" onClick={back} className="text-muted-foreground hover:text-foreground">Clusters</button>
        <span className="text-faint">/</span>
        <span className="font-medium">{cluster}</span>
      </div>
      <ReportGate state={state}>
        {(a) => (
          <>
            <Table<KeywordRow>
              columns={[
                { key: "keyword", label: "Keyword", sortable: true, render: (r) => <span className="font-medium">{r.keyword}</span> },
                { key: "volume", label: "Volume", numeric: true, sortable: true, render: (r) => n(r.volume) },
                { key: "kd", label: "KD", numeric: true, sortable: true, render: (r) => <Difficulty kd={r.kd} /> },
                { key: "cpc", label: "CPC", numeric: true, sortable: true, render: (r) => money(r.cpc) },
              ]}
              rows={a.rows}
              rowKey={(r) => r.keyword}
              sort={view.sort}
              dir={view.dir}
              onSort={sortBy}
            />
            <Pager page={a.page} limit={a.limit} total={a.total} onPage={(page) => set({ page })} />
          </>
        )}
      </ReportGate>
    </>
  );
}
