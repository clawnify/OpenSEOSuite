import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Play } from "lucide-react";
import { PRICE } from "../../shared/price";
import { api, ApiError } from "@/api";
import { useApp } from "@/context";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate, type Route } from "@/hooks/use-router";
import { full, hostOf, pathOf, plural, usd, when } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState, Out, PageBody, PageHeader, Pager, Pill, SectionTitle, Skeleton, Table, Tile, Tiles, type Column } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FieldGroup } from "@/components/ui/dialog";
import type { Audit, AuditSummary, Severity } from "@/types";
import { useProjects } from "./ranks";

type AuditRoute = Extract<Route, { name: "audit" }>;

const MAX_PAGES = 25_000;

/**
 * DataForSEO's site-wide checks, each as the fact it reports (from the On-Page
 * summary's field descriptions). Whether the fact is a problem is common SEO
 * practice, not DataForSEO's verdict.
 */
const SITE_CHECKS: { key: string; yes: string; no: string; good: boolean; minor?: boolean }[] = [
  { key: "ssl", yes: "Has an SSL certificate", no: "No SSL certificate", good: true },
  { key: "test_https_redirect", yes: "HTTP requests redirect to HTTPS", no: "HTTP requests do not redirect to HTTPS", good: true },
  { key: "sitemap", yes: "Sitemap found", no: "No sitemap found", good: true },
  { key: "robots_txt", yes: "robots.txt found", no: "No robots.txt", good: true, minor: true },
  { key: "start_page_deny_flag", yes: "Home page answers 403 Forbidden", no: "Home page is reachable", good: false },
  { key: "test_page_not_found", yes: "Missing pages answer 404", no: "Missing pages do not answer 404", good: true },
  { key: "test_www_redirect", yes: "www and the bare domain redirect to one", no: "www and the bare domain do not redirect to one", good: true },
  { key: "test_directory_browsing", yes: "Directory listings are not open", no: "Directory listings are open", good: true },
  { key: "http2", yes: "Served over HTTP/2", no: "Not served over HTTP/2", good: true, minor: true },
  { key: "test_canonicalization", yes: "Opening the site by IP redirects (301)", no: "Opening the site by IP does not redirect with a 301", good: true, minor: true },
  { key: "test_hidden_server_signature", yes: "Server signature hidden", no: "Server signature visible to crawlers", good: true, minor: true },
];

const SEVERITY: Record<Severity, { label: string; tone: "danger" | "warning" | "slate" }> = {
  error: { label: "Error", tone: "danger" },
  warning: { label: "Warning", tone: "warning" },
  notice: { label: "Notice", tone: "slate" },
};

interface AuditsAnswer {
  audits: Audit[];
  total: number;
  latest: Audit | null;
  defaults: { max_pages: number; javascript: boolean; estimate: number };
}

export function AuditPage({ route, navigate }: { route: AuditRoute; navigate: Navigate }) {
  const { projects, project, picker } = useProjects(route.project, navigate, "/audit");
  const { data, reload } = useLoad<AuditsAnswer>(project ? `/api/projects/${project.id}/audits?limit=10` : null);
  const [starting, setStarting] = useState(false);
  const running = data?.audits.some((a) => a.status === "crawling") ?? false;

  // A crawl in progress: look again every 20 seconds until it is done.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void reload(), 20_000);
    return () => clearInterval(t);
  }, [running, reload]);

  if (route.audit && route.list) return <IssueList auditId={route.audit} list={route.list} back={() => navigate(link("/audit", { project: route.project, audit: route.audit }))} />;

  const shown = (route.audit && data?.audits.find((a) => a.id === route.audit && a.status === "done")) || null;
  return (
    <>
      <PageHeader title="Site audit" meta={project?.domain}>
        {picker}
        {project && (
          <Button onClick={() => setStarting(true)} disabled={running}>
            <Play aria-hidden />
            {running ? "Crawling…" : "Run audit"}
          </Button>
        )}
      </PageHeader>
      {!projects ? (
        <PageBody><Skeleton rows={8} /></PageBody>
      ) : !project ? (
        <PageBody>
          <EmptyState title="Add a site to audit it" detail="An audit crawls your site and checks every page for broken links, missing titles, slow pages and what search engines cannot index." action={<Button onClick={() => navigate("/")}>Go to the dashboard</Button>} />
        </PageBody>
      ) : !data ? (
        <PageBody><Skeleton rows={8} /></PageBody>
      ) : (
        <PageBody>
          {running && (
            <p className="shimmer-text text-[0.8125rem]">
              DataForSEO is crawling {project.domain}. Small sites finish in a few minutes; this page updates on its own.
            </p>
          )}
          {shown ? <Results audit={shown} navigate={navigate} projectId={project.id} /> : data.latest ? <LatestResults id={data.latest.id} navigate={navigate} projectId={project.id} /> : !running && (
            <EmptyState title={`${project.domain} has not been audited yet`} detail={`A crawl of up to ${full(data.defaults.max_pages)} pages costs about ${usd(data.defaults.estimate)}.`} />
          )}
          {data.audits.length > 1 && <PastAudits audits={data.audits} current={shown?.id ?? data.latest?.id} projectId={project.id} navigate={navigate} />}
          <StartAudit open={starting} onOpenChange={setStarting} projectId={project.id} domain={project.domain} defaults={data.defaults} onStarted={reload} />
        </PageBody>
      )}
    </>
  );
}

function LatestResults({ id, navigate, projectId }: { id: string; navigate: Navigate; projectId: string }) {
  const { data } = useLoad<{ audit: Audit }>(`/api/audits/${id}`);
  if (!data) return <Skeleton rows={6} />;
  return <Results audit={data.audit} navigate={navigate} projectId={projectId} />;
}

function Results({ audit, navigate, projectId }: { audit: Audit; navigate: Navigate; projectId: string }) {
  const [severity, setSeverity] = useState<"" | Severity>("");
  if (audit.status === "failed") return <EmptyState title="The last audit did not finish" detail={audit.error ?? undefined} />;
  const s: AuditSummary | null = audit.summary;
  if (!s) return <EmptyState title="This audit has no results" />;
  const open = (list: string) => navigate(link("/audit", { project: projectId, audit: audit.id, list }));
  const issues = s.issues.filter((i) => !severity || i.severity === severity);
  const count = (sev: Severity) => s.issues.filter((i) => i.severity === sev).reduce((a, i) => a + i.pages, 0);
  const checks = SITE_CHECKS.filter((c) => typeof s.site[c.key] === "boolean");
  return (
    <>
      <Tiles className="md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Health score" value={s.score === null ? "–" : Math.round(s.score)} hint="DataForSEO's on-page score, 0 to 100" tone={s.score !== null && s.score >= 90 ? "success" : undefined} />
        <Tile label="Pages crawled" value={full(s.crawled)} hint={s.stop_reason === "limit_exceeded" ? "Stopped at the page limit: there are more pages" : undefined} />
        <Tile label="Errors" value={full(count("error"))} tone={count("error") ? "danger" : undefined} />
        <Tile label="Warnings" value={full(count("warning"))} />
        <Tile label="Broken links" value={full(s.broken_links)} tone={s.broken_links ? "danger" : undefined} />
        <Tile label="Not indexable" value={full(s.non_indexable)} />
      </Tiles>
      <p className="text-[0.8125rem] text-muted-foreground">
        Crawled {when(audit.finished_at)} · {full(audit.pages_crawled)} of up to {full(audit.max_pages)} pages{audit.javascript ? " with JavaScript" : ""}
        {s.stop_reason === "limit_exceeded" && " · the page limit was reached, so the site has more pages"}
      </p>
      <div className="grid gap-8 xl:grid-cols-[1fr_22rem]">
        <section className="flex min-w-0 flex-col gap-3">
          <SectionTitle action={<Segmented label="Severity" value={severity} onChange={(v) => setSeverity(v as "" | Severity)} options={[{ value: "", label: "All" }, { value: "error", label: "Errors" }, { value: "warning", label: "Warnings" }, { value: "notice", label: "Notices" }]} />}>
            Issues
          </SectionTitle>
          {issues.length ? (
            <ul className="flex flex-col">
              {issues.map((i) => (
                <li key={i.check} className="border-b border-rule last:border-0">
                  <button type="button" onClick={() => open(i.check)} className="flex h-8 w-full items-center gap-3 text-left text-[0.8125rem] hover:bg-secondary/60">
                    <Pill tone={SEVERITY[i.severity].tone} className="w-[4.75rem] justify-center">{SEVERITY[i.severity].label}</Pill>
                    <span className="min-w-0 flex-1 truncate">{i.label}</span>
                    <span className="tabular shrink-0 text-muted-foreground">{plural(i.pages, "page")}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[0.8125rem] text-muted-foreground">{severity ? "None at this severity." : "No issues found on the pages crawled."}</p>
          )}
          <div className="flex flex-wrap gap-2 pt-2">
            <Button variant="secondary" onClick={() => open("pages")}>All pages</Button>
            <Button variant="secondary" onClick={() => open("broken-links")}>Broken links</Button>
            <Button variant="secondary" onClick={() => open("outgoing-links")}>Outgoing links</Button>
            <Button variant="secondary" onClick={() => open("non-indexable")}>Not indexable</Button>
            <Button variant="secondary" onClick={() => open("duplicate-titles")}>Duplicate titles</Button>
          </div>
        </section>
        <section className="flex flex-col gap-3">
          <SectionTitle hint={[s.server, s.cms].filter(Boolean).join(" · ") || undefined}>Whole site</SectionTitle>
          <ul className="flex flex-col text-[0.8125rem]">
            {checks.map((c) => {
              const value = s.site[c.key];
              const fine = value === c.good;
              return (
                <li key={c.key} className="flex min-h-8 items-center gap-2.5 border-b border-rule py-1 last:border-0">
                  <span className={cn("size-1.5 shrink-0 rounded-full", fine ? "bg-success-solid" : c.minor ? "bg-warning-solid" : "bg-destructive-solid")} aria-label={fine ? "Fine" : c.minor ? "Worth a look" : "Problem"} />
                  <span>{value ? c.yes : c.no}</span>
                </li>
              );
            })}
            {s.ssl_expires && (
              <li className="flex min-h-8 items-center gap-2.5 py-1 text-muted-foreground">
                <span className="size-1.5 shrink-0" aria-hidden />
                Certificate valid until {when(s.ssl_expires)}
              </li>
            )}
          </ul>
        </section>
      </div>
    </>
  );
}

function PastAudits({ audits, current, projectId, navigate }: { audits: Audit[]; current?: string; projectId: string; navigate: Navigate }) {
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle>Earlier audits</SectionTitle>
      <Table<Audit>
        columns={[
          { key: "started_at", label: "Started", render: (a) => <span className={cn(a.id === current && "font-medium")}>{when(a.started_at)}</span> },
          { key: "status", label: "Status", render: (a) => (a.status === "done" ? <Pill tone="success">Done</Pill> : a.status === "crawling" ? <Pill tone="info">Crawling</Pill> : <FailedPill error={a.error} />) },
          { key: "pages", label: "Pages", numeric: true, render: (a) => full(a.pages_crawled) },
          { key: "score", label: "Score", numeric: true, render: (a) => (a.score === null ? "–" : Math.round(a.score)) },
        ]}
        rows={audits}
        rowKey={(a) => a.id}
        onRow={(a) => a.status === "done" && navigate(link("/audit", { project: projectId, audit: a.id }))}
      />
    </section>
  );
}

function FailedPill({ error }: { error: string | null }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}><Pill tone="danger">Failed</Pill></span>
      </TooltipTrigger>
      <TooltipContent>{error ?? "No reason given"}</TooltipContent>
    </Tooltip>
  );
}

function StartAudit({ open, onOpenChange, projectId, domain, defaults, onStarted }: {
  open: boolean; onOpenChange: (o: boolean) => void; projectId: string; domain: string; defaults: AuditsAnswer["defaults"]; onStarted: () => void;
}) {
  const { refresh } = useApp();
  const [pages, setPages] = useState(String(defaults.max_pages));
  const [js, setJs] = useState(defaults.javascript);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const max = Math.min(MAX_PAGES, Math.max(1, Math.round(Number(pages) || 0)));
  const cost = PRICE.crawl(max, js);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      await api("POST", `/api/projects/${projectId}/audits`, { max_pages: max, javascript: js, confirm: true });
      onOpenChange(false);
      onStarted();
      void refresh();
    } catch (err) {
      setNote(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogBody>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Audit {domain}</DialogTitle>
              <DialogDescription>DataForSEO crawls the site from its home page and checks every page it reaches. You pay for the pages actually crawled.</DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field label="Pages to crawl at most" htmlFor="audit-pages" hint={`Up to ${full(MAX_PAGES)}.`}>
                <Input id="audit-pages" type="number" min={1} max={MAX_PAGES} value={pages} onChange={(e) => setPages(e.target.value)} />
              </Field>
              <Field label="Rendering">
                <Segmented label="Rendering" value={js ? "js" : "html"} onChange={(v) => setJs(v === "js")} options={[{ value: "html", label: "HTML only" }, { value: "js", label: "With JavaScript" }]} />
              </Field>
              {js && <p className="text-[0.75rem] text-muted-foreground">Only needed when the site builds its pages in the browser. It costs ten times as much per page.</p>}
            </FieldGroup>
            {note && <p className="rounded-sm bg-destructive-tint px-3 py-2 text-[0.8125rem] text-destructive">{note}</p>}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">Cancel</Button>
              </DialogClose>
              <Button type="submit" disabled={busy}>
                {busy ? "Starting…" : `Crawl · up to ${usd(cost)}`}
              </Button>
            </DialogFooter>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

type ListRow = Record<string, unknown>;
interface ListAnswer { list: string; label: string; type: "pages" | "links" | "reasons"; total: number; rows: ListRow[]; page: number; limit: number }

const s = (v: unknown) => (typeof v === "string" ? v : "");

function IssueList({ auditId, list, back }: { auditId: string; list: string; back: () => void }) {
  const [page, setPage] = useState(1);
  const { data, loading } = useLoad<ListAnswer>(`/api/audits/${auditId}/list/${encodeURIComponent(list)}?page=${page}&limit=50`);
  const columns: Column<ListRow>[] =
    data?.type === "links"
      ? [
          { key: "from", label: "On page", className: "max-w-[18rem]", render: (r) => <Out href={s(r.from)} className="text-muted-foreground">{pathOf(s(r.from))}</Out> },
          { key: "to", label: "Links to", className: "max-w-[24rem]", render: (r) => <Out href={s(r.to)} className="font-medium">{hostOf(s(r.to))}{pathOf(s(r.to)) === "/" ? "" : pathOf(s(r.to))}</Out> },
          { key: "text", label: "Link text", className: "max-w-[14rem]", render: (r) => s(r.text) || <span className="text-faint">–</span> },
          { key: "status", label: "Status", numeric: true, render: (r) => (r.broken ? <Pill tone="danger">{String(r.status ?? "Broken")}</Pill> : (r.status as number | null) ?? "–") },
          { key: "follow", label: "", render: (r) => (r.dofollow ? "" : <span className="text-[0.75rem] text-muted-foreground">Nofollow</span>) },
        ]
      : data?.type === "reasons"
        ? [
            { key: "url", label: "Page", className: "max-w-[32rem]", render: (r) => <Out href={s(r.url)} className="font-medium">{pathOf(s(r.url))}</Out> },
            { key: "reason", label: "Why it cannot be indexed", render: (r) => s(r.reason).replace(/_/g, " ") },
          ]
        : [
            { key: "url", label: "Page", className: "max-w-[26rem]", render: (r) => (
              <span className="flex min-w-0 flex-col leading-4">
                <Out href={s(r.url)} className="truncate font-medium">{pathOf(s(r.url))}</Out>
                <span className="truncate text-[0.75rem] text-muted-foreground">{s(r.title) || "No title"}</span>
              </span>
            ) },
            { key: "status", label: "Status", numeric: true, render: (r) => (r.status as number | null) ?? "–" },
            { key: "score", label: "Score", numeric: true, render: (r) => (typeof r.score === "number" ? Math.round(r.score) : "–") },
            { key: "words", label: "Words", numeric: true, render: (r) => full(r.words as number | null) },
            { key: "depth", label: "Clicks deep", numeric: true, render: (r) => (r.depth as number | null) ?? "–" },
            { key: "load_ms", label: "Load", numeric: true, render: (r) => (typeof r.load_ms === "number" ? `${full(r.load_ms)} ms` : "–") },
          ];
  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" onClick={back} aria-label="Back to the audit" className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
                  <ArrowLeft className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Back to the audit</TooltipContent>
            </Tooltip>
            {data?.label ?? "Issue"}
          </span>
        }
        meta={data ? `${full(data.total)} ${data.type === "links" ? "links" : "pages"}` : undefined}
      />
      <PageBody>
        {!data ? (
          <Skeleton rows={10} label={loading ? "Reading the crawl from DataForSEO" : undefined} />
        ) : (
          <>
            <Table columns={columns} rows={data.rows} rowKey={(r, i) => `${s(r.url) || s(r.from)}|${s(r.to)}|${i}`} empty={<EmptyState title="Nothing here: no page has this issue." />} />
            <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
            <p className="text-[0.75rem] text-muted-foreground">Read free of charge from DataForSEO's copy of the crawl.</p>
          </>
        )}
      </PageBody>
    </>
  );
}
