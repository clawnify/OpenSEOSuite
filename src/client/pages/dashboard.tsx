import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, Plus, TriangleAlert } from "lucide-react";
import { api, ApiError } from "@/api";
import { useApp } from "@/context";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate } from "@/hooks/use-router";
import { compact, delta, full, percent, usd, when } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Card, PageBody, PageHeader, Skeleton } from "@/components/shared";
import { dateLabel, rangeLabel } from "@/components/charts";
import { endOnReading, linkDrop, monthStart } from "../../shared/trend";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FieldGroup } from "@/components/ui/dialog";
import type { Cadence, ProjectCard } from "@/types";

// A new site's first overview: one Labs request plus the backlinks summary.
const OVERVIEW_COST = 0.036;
/** How often a site is read again, as the setting says (Settings → Read your sites' numbers). */
const reread = (c: Cadence | undefined) => (c === "daily" ? "again every day" : c === "off" ? "again only when you refresh it" : "again every week");

export function DashboardPage({ navigate }: { navigate: Navigate }) {
  const { status } = useApp();
  const { data, reload } = useLoad<{ projects: ProjectCard[]; total: number }>("/api/projects?limit=50");
  const [adding, setAdding] = useState(false);
  const projects = data?.projects ?? [];
  const connected = status?.dataforseo.connected ?? false;

  return (
    <>
      <PageHeader title="Dashboard" meta={status?.dataforseo.balance !== null && status ? `Balance ${usd(status.dataforseo.balance)}` : undefined}>
        {projects.length > 0 && (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add site
          </Button>
        )}
      </PageHeader>
      <PageBody>
        {!data || !status ? (
          <Skeleton rows={6} />
        ) : (
          <>
            {(!connected || projects.length === 0 || !projects.some((p) => p.tracked.total) || !projects.some((p) => p.audit)) && (
              <FirstRun connected={connected} projects={projects} onAdd={() => setAdding(true)} navigate={navigate} />
            )}
            {projects.length > 0 && (
              <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
                {projects.map((p) => (
                  <SiteCard key={p.id} p={p} navigate={navigate} />
                ))}
              </div>
            )}
          </>
        )}
      </PageBody>
      <AddSite open={adding} onOpenChange={setAdding} onAdded={(id) => { void reload(); navigate(link("/ranks", { project: id })); }} />
    </>
  );
}

function FirstRun({ connected, projects, onAdd, navigate }: { connected: boolean; projects: ProjectCard[]; onAdd: () => void; navigate: Navigate }) {
  const cadence = useApp().status?.settings.snapshot_cadence;
  const first = projects[0];
  const steps = [
    { done: connected, title: "Connect DataForSEO", detail: "In Clawnify, open Integrations and add DataForSEO with the API login and password from app.dataforseo.com. You pay DataForSEO per request; there is no subscription." },
    { done: projects.length > 0, title: "Add your site", detail: `Its traffic, keywords and backlinks are fetched once (about ${usd(OVERVIEW_COST)}) and then read ${reread(cadence)}.`, action: connected && !projects.length ? <Button onClick={onAdd}>Add site</Button> : null },
    { done: projects.some((p) => p.tracked.total > 0), title: "Track your keywords", detail: "Each keyword is checked on Google daily for about $0.018 a month.", action: first && !first.tracked.total ? <Button variant="secondary" onClick={() => navigate(link("/ranks", { project: first.id }))}>Track keywords</Button> : null },
    { done: projects.some((p) => p.audit), title: "Audit your site", detail: "A crawl checks every page for broken links, missing titles and what search engines cannot index. 500 pages cost about $0.08.", action: first && !first.audit ? <Button variant="secondary" onClick={() => navigate(link("/audit", { project: first.id }))}>Run an audit</Button> : null },
  ];
  return (
    <section aria-labelledby="first-run" className="flex max-w-2xl flex-col gap-4 rounded-md bg-card p-4 shadow-edge md:p-5">
      <div>
        <h2 id="first-run" className="text-[1.0625rem] font-semibold">Get set up</h2>
        <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">Keyword research, any site's backlinks and traffic, rank tracking and audits, paid per request on your own DataForSEO account.</p>
      </div>
      <ol className="flex flex-col">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3 border-b border-rule py-3 last:border-0">
            <span className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[0.75rem] font-medium", s.done ? "bg-success-solid text-background" : "bg-secondary text-muted-foreground")}>
              {s.done ? <Check className="size-3" aria-label="Done" /> : i + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className={cn("font-medium", s.done && "text-muted-foreground line-through")}>{s.title}</span>
              {!s.done && <span className="text-[0.8125rem] text-muted-foreground">{s.detail}</span>}
            </div>
            {!s.done && s.action}
          </li>
        ))}
      </ol>
    </section>
  );
}

const shortDate = (iso: string) => dateLabel(Date.parse(iso), "day", false);

/** A reading's change since the one before: "↓ 3 since 19 Dec", coloured by direction. */
function Since({ now, before, at, invert }: { now: number | null; before: number | null; at: string | null; invert?: boolean }) {
  if (now === null || before === null || !at) return <span>First reading</span>;
  const d = now - before;
  if (d === 0) return <span>No change since {shortDate(at)}</span>;
  const good = invert ? d < 0 : d > 0;
  return (
    <span>
      <span className={cn("inline-flex items-center gap-0.5 font-medium", good ? "text-success" : "text-destructive")}>
        {d > 0 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />}
        {full(Math.abs(d))}
      </span>{" "}
      since {shortDate(at)}
    </span>
  );
}

/**
 * The traffic trend at the bottom of the focal panel. Four points or more are
 * a line over a wash, from zero; fewer are shown as labelled points, never a
 * line. Hovering a point names it.
 */
function HeroChart({ points }: { points: { t: number; v: number; label: string }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const H = 112;
  const max = Math.max(1, ...points.map((p) => p.v)) * 1.18;
  const line = points.length >= 4;
  const t0 = points[0]?.t ?? 0;
  const t1 = points[points.length - 1]?.t ?? 1;
  // Few points sit well inside the edges so their labels fit; a line keeps its end dots inside the panel.
  const [from, width] = line ? [2, 96] : [10, 80];
  const xPct = (t: number) => (t1 === t0 ? 50 : from + ((t - t0) / (t1 - t0)) * width);
  const y = (v: number) => H - 6 - (v / max) * (H - 12);
  const d = points.map((p, i) => `${i ? "L" : "M"}${xPct(p.t).toFixed(2)},${y(p.v).toFixed(1)}`).join("");
  const shown = new Set([points.length - 1, line ? (hover ?? -1) : -1].filter((i) => i >= 0));
  if (!line) points.forEach((_, i) => shown.add(i));
  return (
    <div
      className="relative mt-3 text-cat-4-solid"
      style={{ height: H }}
      onPointerMove={(e) => {
        if (!line) return;
        const r = e.currentTarget.getBoundingClientRect();
        const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
        let best = 0;
        points.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(points[best].t - t)) best = i; });
        setHover(best);
      }}
      onPointerLeave={() => setHover(null)}
      role="img"
      aria-label={points.map((p) => p.label).join(", ")}
    >
      {line && (
        <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
          <path d={`${d}L${from + width},${H}L${from},${H}Z`} fill="currentColor" fillOpacity={0.12} />
          <path d={d} fill="none" stroke="currentColor" strokeWidth={2.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
      )}
      {points.map((p, i) =>
        shown.has(i) ? (
          <span key={p.t} className="absolute" style={{ left: `${xPct(p.t)}%`, top: y(p.v) }}>
            <span className={cn("absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2", i === points.length - 1 ? "border-card bg-cat-4-solid" : "border-cat-4-solid bg-card")} />
            <span
              className={cn(
                "absolute whitespace-nowrap text-[0.75rem] tabular-nums text-cat-4-text [text-shadow:0_0_3px_var(--card),0_0_3px_var(--card),0_0_3px_var(--card)]",
                i === points.length - 1 && "font-semibold",
                xPct(p.t) > 75 ? "right-2" : xPct(p.t) < 25 ? "left-2" : "-translate-x-1/2",
                y(p.v) < 30 ? "top-2" : "-top-6",
              )}
            >
              {p.label}
            </span>
          </span>
        ) : null,
      )}
    </div>
  );
}

function SiteCard({ p, navigate }: { p: ProjectCard; navigate: Navigate }) {
  const { status, confirmSpend, setError, refresh } = useApp();
  const [loading, setLoading] = useState(false);
  const l = p.latest;
  const b = p.previous;
  const t = p.tracked;
  const site = () => navigate(link("/site", { target: p.domain }));
  const readings = p.series.filter((s) => s.traffic !== null).map((s) => ({ t: Date.parse(s.at), v: s.traffic as number, label: `${shortDate(s.at)} · ${full(s.traffic)}` }));
  const months = (p.months ?? []).filter((m) => m.traffic !== null).map((m) => ({ t: monthStart(m.month), v: m.traffic as number, label: `${dateLabel(monthStart(m.month), "month")} · ${full(m.traffic)}` }));
  // The site's own readings once there are four; before that its monthly history when it was fetched; else the readings as points.
  // The newest reading is the same estimate as the monthly history, taken later: the line ends on it, as the headline does.
  const monthly = endOnReading(months, readings);
  const ending = monthly[monthly.length - 1] !== months[months.length - 1] ? monthly[monthly.length - 1] : null;
  const chart = readings.length >= 4 ? readings : monthly.length >= 4 ? monthly : readings;
  const span = chart.length < 2 ? null
    : chart === readings ? `${p.cadence === "daily" ? "Daily" : "Weekly"} readings since ${shortDate(p.series[0].at)}`
    : ending ? `By month since ${dateLabel(chart[0].t, "month")}, then the ${shortDate(new Date(ending.t).toISOString())} reading`
    : `${rangeLabel(chart[0].t, chart[chart.length - 1].t, "month")}, by month`;
  const traffic = delta(l?.traffic, b?.traffic);
  const trafficPct = traffic !== null && b?.traffic != null ? percent(l!.traffic as number, b.traffic) : null;
  const links = linkDrop(p.series.map((s) => s.referring_domains));
  const auditCost = (status?.settings.audit_max_pages ?? 500) * 0.00015;

  const loadHistory = async () => {
    if (!(await confirmSpend("Fetch this site's traffic, value and keywords for every month since October 2020", p.history_estimate))) return;
    setLoading(true);
    try {
      await api("POST", "/api/reports/history", { subject: p.domain, confirm: true });
      void refresh();
      site();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[0.625rem] bg-foreground font-semibold text-background" aria-hidden>
          {(p.name || p.domain).slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={site} className="block max-w-full truncate text-left text-[0.9375rem] font-semibold hover:underline">
            {p.name || p.domain}
          </button>
          <p className="truncate text-[0.8125rem] text-muted-foreground">
            {p.domain} · {!l ? "no numbers yet" : b ? `reading of ${shortDate(l.at)}, compared with ${shortDate(b.at)}` : `first reading, ${shortDate(l.at)}`}
          </p>
        </div>
        <Button variant="secondary" onClick={site}>Open</Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] md:gap-5">
        <section aria-label="Organic traffic" className="relative flex min-h-56 flex-col overflow-hidden rounded-md bg-linear-to-b from-cat-4-tint to-card px-4 pt-4 ring-1 ring-cat-4-solid/15 ring-inset md:px-5">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-cat-4-text">
              <span className="size-2 rounded-[0.125rem] bg-cat-4-solid" aria-hidden />
              Organic traffic
            </span>
            <span className="text-[0.75rem] text-muted-foreground">
              {span ?? (readings.length ? `${readings.length === 1 ? "1 reading" : `${readings.length} readings`} so far` : "")}
              {!p.months && readings.length < 4 && (
                <>
                  {" · "}
                  <button type="button" disabled={loading} onClick={() => void loadHistory()} className="text-foreground underline underline-offset-2 hover:no-underline disabled:opacity-50">
                    {loading ? "Asking DataForSEO…" : `Load monthly history · ${usd(p.history_estimate)}`}
                  </button>
                </>
              )}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
            <span className="text-[2rem] font-semibold leading-tight tracking-[-0.02em] tabular-nums">{compact(l?.traffic)}</span>
            <span className="text-[0.8125rem] text-muted-foreground">visits a month from Google, estimated</span>
          </div>
          {traffic !== null && b && (
            <span className={cn(
              "mt-1.5 inline-flex w-fit items-center gap-1 rounded-full px-2 text-[0.8125rem] font-medium leading-5 tabular-nums",
              traffic > 0 ? "bg-success-tint text-success" : traffic < 0 ? "bg-destructive-tint text-destructive" : "bg-secondary text-muted-foreground",
            )}>
              {traffic > 0 ? <ArrowUp className="size-3" aria-hidden /> : traffic < 0 ? <ArrowDown className="size-3" aria-hidden /> : null}
              {traffic === 0 ? "No change" : full(Math.abs(traffic))}
              <span className="font-normal">since {shortDate(b.at)}{trafficPct !== null && traffic !== 0 ? ` · ${trafficPct > 0 ? "+" : ""}${trafficPct}%` : ""}</span>
            </span>
          )}
          <div className="-mx-4 mt-auto md:-mx-5">{chart.length > 0 && <HeroChart points={chart} />}</div>
        </section>

        <div className="flex flex-col">
          <StatRow label="Keywords in Google's top 100" value={full(l?.keywords)}>
            <Since now={l?.keywords ?? null} before={b?.keywords ?? null} at={b?.at ?? null} />
          </StatRow>
          {links ? (
            <div className="my-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 rounded-sm bg-destructive-tint px-3 py-3 ring-1 ring-destructive/20 ring-inset">
              <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-destructive">
                <TriangleAlert className="size-3.5" aria-hidden />
                Sites linking to it
              </span>
              <span className="text-right text-[1.0625rem] font-semibold leading-tight tabular-nums">{full(l?.referring_domains)}</span>
              <span className="col-span-2 text-[0.8125rem] text-destructive">
                ↓ {full(links.drop)} from about {full(links.before)} in the three readings before.{" "}
                <button type="button" onClick={() => navigate(link("/site", { target: p.domain, report: "referring-domains" }))} className="underline underline-offset-2 hover:no-underline">
                  See them in Referring domains
                </button>
              </span>
            </div>
          ) : (
            <StatRow label="Sites linking to it" value={full(l?.referring_domains)}>
              <Since now={l?.referring_domains ?? null} before={b?.referring_domains ?? null} at={b?.at ?? null} />
            </StatRow>
          )}
          <StatRow label="Domain rank, out of 1,000" value={full(l?.rank)} last>
            <Since now={l?.rank ?? null} before={b?.rank ?? null} at={b?.at ?? null} />
          </StatRow>
        </div>
      </div>

      <div className="grid grid-cols-1 border-t border-rule md:grid-cols-2">
        <Figures
          title="Rank tracker"
          action={t.total ? "Open" : "Track keywords"}
          onClick={() => navigate(link("/ranks", { project: p.id }))}
          figures={t.total ? [
            { value: full(t.total), label: "tracked" },
            { value: full(t["1-3"]), label: "top 3" },
            { value: full(t["4-10"]), label: "4 to 10" },
            { value: full(t["11-20"]), label: "11 to 20" },
            { value: full(t["21+"] + t.none), label: "below 20" },
          ] : null}
          note={t.total ? (t.unchecked ? `${full(t.unchecked)} not checked yet` : null) : "No keywords yet. Add the ones you want to rank for"}
        />
        <Figures
          title="Site audit"
          action={p.audit || p.audit_running ? "Open" : "Run an audit"}
          onClick={() => navigate(link("/audit", { project: p.id }))}
          figures={p.audit ? [
            { value: p.audit.score === null ? "–" : String(Math.round(p.audit.score)), label: "health score", change: p.audit.score !== null && p.audit.previous !== null ? Math.round(p.audit.score) - Math.round(p.audit.previous) : null },
            { value: full(p.audit.pages), label: p.audit.pages === 1 ? "page crawled" : "pages crawled" },
            { value: p.audit.finished_at ? shortDate(p.audit.finished_at) : "–", label: "last crawl" },
          ] : null}
          note={p.audit_running ? "Crawling now…" : p.audit ? null : `Not run yet. About ${usd(auditCost)} for ${full(status?.settings.audit_max_pages ?? 500)} pages`}
          divided
        />
      </div>
    </Card>
  );
}

/** One figure of a summary card: label left, value right, what moved under it. */
function StatRow({ label, value, children, last }: { label: string; value: string; children: ReactNode; last?: boolean }) {
  return (
    <div className={cn("grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 px-3 py-3", !last && "border-b border-rule")}>
      <span className="text-[0.8125rem] text-muted-foreground">{label}</span>
      <span className="text-right text-[1.0625rem] font-semibold leading-tight tabular-nums">{value}</span>
      <span className="col-span-2 text-[0.75rem] text-muted-foreground">{children}</span>
    </div>
  );
}

/** One of the site's tools as its figures, value over label; a sentence instead when it has none yet. */
function Figures({ title, figures, note, action, onClick, divided }: {
  title: string;
  figures: { value: string; label: string; change?: number | null }[] | null;
  note: string | null;
  action: string;
  onClick: () => void;
  divided?: boolean;
}) {
  return (
    <div className={cn("flex flex-col gap-2 pt-3.5 md:pr-4", divided && "max-md:mt-3.5 max-md:border-t max-md:border-rule md:border-l md:border-rule md:pl-4")}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[0.8125rem] font-medium text-muted-foreground">{title}</span>
        <button type="button" onClick={onClick} className="shrink-0 whitespace-nowrap text-[0.8125rem] font-medium underline underline-offset-2 hover:no-underline">
          {action}
        </button>
      </div>
      {figures && (
        <dl className="flex flex-wrap gap-x-4 gap-y-2 sm:gap-x-6">
          {figures.map((f) => (
            <div key={f.label} className="flex flex-col">
              <dt className="order-last text-[0.75rem] text-muted-foreground">{f.label}</dt>
              <dd className="flex items-baseline gap-1.5 text-[1.0625rem] font-semibold leading-tight tabular-nums">
                {f.value}
                {f.change ? (
                  <span className={cn("text-[0.75rem] font-medium", f.change > 0 ? "text-success" : "text-destructive")}>
                    {f.change > 0 ? "+" : "−"}{Math.abs(f.change)}
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {note && <p className="text-[0.8125rem] text-muted-foreground">{note}</p>}
    </div>
  );
}

function AddSite({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (o: boolean) => void; onAdded: (id: string) => void }) {
  const { setError, refresh, status } = useApp();
  const [domain, setDomain] = useState("");
  const [name, setName] = useState("");
  const [competitors, setCompetitors] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!domain.trim()) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await api<{ project: { id: string }; note: string | null }>("POST", "/api/projects", {
        domain: domain.trim(),
        name: name.trim() || undefined,
        competitors: competitors.split(/[\s,]+/).filter(Boolean),
      });
      void refresh();
      onOpenChange(false);
      setDomain("");
      setName("");
      setCompetitors("");
      if (r.note) setError(r.note);
      onAdded(r.project.id);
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
              <DialogTitle>Add a site</DialogTitle>
              <DialogDescription>Its traffic, keywords and backlinks are fetched now for about {usd(OVERVIEW_COST)} and then read {reread(status?.settings.snapshot_cadence)}.</DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field label="Domain" htmlFor="site-domain">
                <Input id="site-domain" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.com" autoFocus required />
              </Field>
              <Field label="Name" htmlFor="site-name" hint="Optional. Shown on the dashboard.">
                <Input id="site-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Example Ltd" />
              </Field>
              <Field label="Competitors" htmlFor="site-competitors" hint="Optional. Up to 10 domains, separated by commas. Used for content gap and link intersect.">
                <Input id="site-competitors" value={competitors} onChange={(e) => setCompetitors(e.target.value)} placeholder="rival.com, other.com" />
              </Field>
            </FieldGroup>
            {note && <p className="rounded-sm bg-destructive-tint px-3 py-2 text-[0.8125rem] text-destructive">{note}</p>}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={busy || !domain.trim()}>
                {busy ? "Adding…" : `Add site · ${usd(OVERVIEW_COST)}`}
              </Button>
            </DialogFooter>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

