import { useState, type FormEvent } from "react";
import { Check, Plus } from "lucide-react";
import { api, ApiError } from "@/api";
import { useApp } from "@/context";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate } from "@/hooks/use-router";
import { compact, delta, usd, when } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Card, PageBody, PageHeader, Skeleton, Tile } from "@/components/shared";
import { SegmentBar } from "@/components/charts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FieldGroup } from "@/components/ui/dialog";
import type { ProjectCard } from "@/types";

// A new site's first overview: one Labs request plus the backlinks summary.
const OVERVIEW_COST = 0.036;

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
              <div className="grid gap-4 2xl:grid-cols-2">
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
  const first = projects[0];
  const steps = [
    { done: connected, title: "Connect DataForSEO", detail: "In Clawnify, open Integrations and add DataForSEO with the API login and password from app.dataforseo.com. You pay DataForSEO per request; there is no subscription." },
    { done: projects.length > 0, title: "Add your site", detail: `Its traffic, keywords and backlinks are fetched once (about ${usd(OVERVIEW_COST)}) and refreshed weekly.`, action: connected && !projects.length ? <Button onClick={onAdd}>Add site</Button> : null },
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

function SiteCard({ p, navigate }: { p: ProjectCard; navigate: Navigate }) {
  const l = p.latest;
  const b = p.previous;
  const series = p.series;
  const t = p.tracked;
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button type="button" onClick={() => navigate(link("/site", { target: p.domain }))} className="truncate text-left text-[0.9375rem] font-semibold hover:underline">
            {p.name || p.domain}
          </button>
          <p className="truncate text-[0.8125rem] text-muted-foreground">
            {p.domain} {l ? `· updated ${when(l.at)}` : "· no numbers yet"}
          </p>
        </div>
        <Button variant="secondary" onClick={() => navigate(link("/site", { target: p.domain }))}>
          Open
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Organic traffic" value={compact(l?.traffic)} change={delta(l?.traffic, b?.traffic)} trend={series.map((s) => s.traffic)} hint="Estimated monthly visits from Google, by DataForSEO" />
        <Tile label="Organic keywords" value={compact(l?.keywords)} change={delta(l?.keywords, b?.keywords)} trend={series.map((s) => s.keywords)} />
        <Tile label="Referring domains" value={compact(l?.referring_domains)} change={delta(l?.referring_domains, b?.referring_domains)} trend={series.map((s) => s.referring_domains)} />
        <Tile label="Domain rank" value={compact(l?.rank)} change={delta(l?.rank, b?.rank)} trend={series.map((s) => s.rank)} hint="DataForSEO's link strength score, 0 to 1,000" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <button type="button" onClick={() => navigate(link("/ranks", { project: p.id }))} className="flex flex-col gap-2 rounded-sm text-left">
          <span className="text-[0.8125rem] font-medium">
            Tracked keywords <span className="tabular text-muted-foreground">{t.total.toLocaleString()}</span>
          </span>
          {t.total ? (
            <SegmentBar
              parts={[
                { label: "1–3", value: t["1-3"], tone: "bg-success-solid" },
                { label: "4–10", value: t["4-10"], tone: "bg-cat-0-solid" },
                { label: "11–20", value: t["11-20"], tone: "bg-warning-solid" },
                { label: "21+", value: t["21+"], tone: "bg-cat-1-solid" },
                { label: "Not found", value: t.none + t.unchecked, tone: "bg-border" },
              ]}
            />
          ) : (
            <span className="text-[0.8125rem] text-muted-foreground">None yet. Add the keywords you want to rank for.</span>
          )}
        </button>
        <button type="button" onClick={() => navigate(link("/audit", { project: p.id }))} className="flex flex-col gap-1 rounded-sm text-left">
          <span className="text-[0.8125rem] font-medium">Site audit</span>
          {p.audit_running ? (
            <span className="shimmer-text text-[0.8125rem]">Crawling now…</span>
          ) : p.audit ? (
            <span className="flex items-baseline gap-2">
              <span className="tabular text-xl font-semibold">{p.audit.score === null ? "–" : Math.round(p.audit.score)}</span>
              <span className="text-[0.8125rem] text-muted-foreground">
                health score · {p.audit.pages.toLocaleString()} pages · {when(p.audit.finished_at)}
              </span>
            </span>
          ) : (
            <span className="text-[0.8125rem] text-muted-foreground">Not audited yet.</span>
          )}
        </button>
      </div>
    </Card>
  );
}

function AddSite({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (o: boolean) => void; onAdded: (id: string) => void }) {
  const { setError, refresh } = useApp();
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
              <DialogDescription>Its traffic, keywords and backlinks are fetched now for about {usd(OVERVIEW_COST)} and refreshed once a week.</DialogDescription>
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

