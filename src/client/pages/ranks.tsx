import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Plus, RefreshCw, Trash2 } from "lucide-react";
import { trackCost } from "../../shared/price";
import { api, ApiError } from "@/api";
import { useApp } from "@/context";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate, type Route } from "@/hooks/use-router";
import { ago, full, money, pathOf, until, usd, when } from "@/lib/format";
import { LineChart } from "@/components/charts";
import { useDebounced } from "@/components/report";
import {
  Chip, Difficulty, EmptyState, Filter, Intent, n, Out, PageBody, PageHeader, Pager, Position, SectionTitle, Skeleton, Table, Tile, Tiles, Toolbar, type Column,
} from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Segmented, Select } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Buckets, ProjectCard, Tracked } from "@/types";

type RanksRoute = Extract<Route, { name: "ranks" }>;

const BANDS = [
  { value: "", label: "All" },
  { value: "1-3", label: "1–3" },
  { value: "4-10", label: "4–10" },
  { value: "11-20", label: "11–20" },
  { value: "21+", label: "21+" },
  { value: "none", label: "Not found" },
];

/** The site picker every page about your own sites shares; with no site yet it says how to add one. */
export function useProjects(selected: string | undefined, navigate: Navigate, path: string) {
  const { data } = useLoad<{ projects: ProjectCard[] }>("/api/projects?limit=100");
  const projects = data?.projects ?? null;
  const project = projects?.find((p) => p.id === selected) ?? projects?.[0] ?? null;
  const picker =
    projects && projects.length > 1 && project ? (
      <Select label="Site" options={projects.map((p) => ({ value: p.id, label: p.name || p.domain, hint: p.domain }))} value={project.id} onChange={(id) => navigate(link(path, { project: id }))} />
    ) : null;
  return { projects, project, picker };
}

export function RanksPage({ route, navigate }: { route: RanksRoute; navigate: Navigate }) {
  const { projects, project, picker } = useProjects(route.project, navigate, "/ranks");
  if (route.keyword) return <KeywordDetail id={route.keyword} navigate={navigate} />;
  return (
    <>
      <PageHeader title="Rank tracker" meta={project?.domain}>
        {picker}
        {project && <Actions project={project} />}
      </PageHeader>
      {!projects ? (
        <PageBody><Skeleton rows={8} /></PageBody>
      ) : !project ? (
        <PageBody>
          <EmptyState title="Add a site to track its rankings" detail="Rank tracking checks where your site appears on Google for the keywords you choose, every day." action={<Button onClick={() => navigate("/")}>Go to the dashboard</Button>} />
        </PageBody>
      ) : (
        <Keywords key={project.id} project={project} navigate={navigate} />
      )}
    </>
  );
}

interface KeywordsAnswer {
  keywords: Tracked[];
  total: number;
  page: number;
  limit: number;
  buckets: Buckets;
  monthly_cost: number;
  cadence: "daily" | "weekly" | "off";
  depth: number;
}

function Actions({ project }: { project: ProjectCard }) {
  const { status, confirmSpend, setError, refresh } = useApp();
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState(false);
  const depth = status?.settings.rank_depth ?? 10;
  const checkNow = async () => {
    const cost = trackCost(project.tracked.total, depth) - trackCost(project.tracked.total, 0);
    if (!(await confirmSpend(`Check all ${full(project.tracked.total)} keywords now`, cost, "Each keyword is checked on Google right away, outside the schedule. Results arrive within a few minutes."))) return;
    setChecking(true);
    try {
      await api("POST", `/api/projects/${project.id}/check`, { confirm: true });
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  };
  return (
    <>
      {project.tracked.total > 0 && (
        <Button variant="secondary" onClick={() => void checkNow()} disabled={checking}>
          <RefreshCw aria-hidden />
          Check now
        </Button>
      )}
      <Button onClick={() => setAdding(true)}>
        <Plus aria-hidden />
        Add keywords
      </Button>
      <AddKeywords project={project} open={adding} onOpenChange={setAdding} />
    </>
  );
}

function Keywords({ project, navigate }: { project: ProjectCard; navigate: Navigate }) {
  const [band, setBand] = useState("");
  const [text, setText] = useState("");
  const search = useDebounced(text);
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "position", dir: "asc" });
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [band, search, sort]);
  const q = new URLSearchParams({ page: String(page), limit: "50", sort: sort.key, dir: sort.dir });
  if (band) q.set("band", band);
  if (search) q.set("search", search);
  const { data, reload } = useLoad<KeywordsAnswer>(`/api/projects/${project.id}/keywords?${q}`);
  const waiting = (data?.keywords ?? []).some((k) => k.task_id);
  // Checks posted to Google come back within minutes: look again until they have.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void reload(), 20_000);
    return () => clearInterval(t);
  }, [waiting, reload]);

  if (!data) return <PageBody><Skeleton rows={10} /></PageBody>;
  const b = data.buckets;
  if (!b.total) {
    return (
      <PageBody>
        <EmptyState title="No keywords tracked yet" detail={`Add the searches you want ${project.domain} to be found for. Each is checked on Google ${data.cadence === "weekly" ? "weekly" : "daily"} and every position is kept.`} />
      </PageBody>
    );
  }
  const columns: Column<Tracked>[] = [
    { key: "keyword", label: "Keyword", sortable: true, render: (r) => <span className="font-medium">{r.keyword}</span> },
    { key: "intent", label: "Intent", render: (r) => <Intent value={r.intent} /> },
    { key: "position", label: "Position", numeric: true, sortable: true, render: (r) =>
      r.task_id && !r.checked_at ? <span className="shimmer-text">Checking</span>
      : r.error ? <ErrorMark text={r.error} />
      : r.checked_at && r.position === null ? <span className="text-muted-foreground">Not in top {data.depth}</span>
      : <Position now={r.position} before={r.previous_position} /> },
    { key: "best_position", label: "Best", numeric: true, sortable: true, render: (r) => r.best_position ?? "–" },
    { key: "volume", label: "Volume", numeric: true, sortable: true, render: (r) => n(r.volume) },
    { key: "kd", label: "KD", numeric: true, sortable: true, render: (r) => <Difficulty kd={r.kd} /> },
    { key: "cpc", label: "CPC", numeric: true, render: (r) => money(r.cpc) },
    { key: "url", label: "Ranking page", className: "max-w-[16rem]", render: (r) => (r.url ? <Out href={r.url} className="text-muted-foreground">{pathOf(r.url)}</Out> : "–") },
    { key: "checked_at", label: "Checked", numeric: true, sortable: true, render: (r) => <span className="text-muted-foreground">{ago(r.checked_at)}</span> },
  ];
  return (
    <PageBody>
      <Tiles className="md:grid-cols-5">
        <Tile label="Tracked" value={full(b.total)} />
        <Tile label="Positions 1–3" value={full(b["1-3"])} tone={b["1-3"] ? "success" : undefined} />
        <Tile label="Positions 4–10" value={full(b["4-10"])} />
        <Tile label="Positions 11–20" value={full(b["11-20"])} />
        <Tile label={`Not in the top ${data.depth}`} value={full(b.none + b["21+"])} />
      </Tiles>
      <div className="flex flex-col gap-3">
        <Toolbar
          right={
            <span>
              {data.cadence === "off" ? "Checks are paused in Settings" : `Checked ${data.cadence} · about ${usd(data.monthly_cost)} a month`}
            </span>
          }
        >
          <Filter value={text} onChange={setText} placeholder="Filter keywords" />
          <Segmented label="Position" options={BANDS} value={band} onChange={setBand} />
        </Toolbar>
        <Table columns={columns} rows={data.keywords} rowKey={(r) => r.id} sort={sort.key} dir={sort.dir}
          onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : key === "position" || key === "best_position" || key === "keyword" ? "asc" : "desc" }))}
          onRow={(r) => navigate(link("/ranks", { project: project.id, keyword: r.id }))}
          empty={<EmptyState title="No keyword matches the filter" />} />
        <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
      </div>
    </PageBody>
  );
}

function ErrorMark({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="text-destructive">Failed</span>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

function AddKeywords({ project, open, onOpenChange }: { project: ProjectCard; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { status, setError, refresh } = useApp();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const list = [...new Set(text.split(/[\n,]+/).map((k) => k.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean))];
  const depth = status?.settings.rank_depth ?? 10;
  const cost = trackCost(list.length, depth);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!list.length) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await api<{ added: number; skipped: number; lookup_error: string | null }>("POST", `/api/projects/${project.id}/keywords`, { keywords: list, confirm: true });
      if (r.lookup_error) setError(`Keywords added, but their volumes could not be looked up: ${r.lookup_error}`);
      setText("");
      onOpenChange(false);
      void refresh();
    } catch (err) {
      setNote(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogBody>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Track keywords for {project.domain}</DialogTitle>
              <DialogDescription>
                One per line. Their volume and difficulty are looked up now and each is checked on Google within minutes, then{" "}
                {status?.settings.rank_cadence === "weekly" ? "weekly" : "daily"}.
              </DialogDescription>
            </DialogHeader>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder={"crm for plumbers\nplumbing job software"} aria-label="Keywords" autoFocus />
            {note && <p className="rounded-sm bg-destructive-tint px-3 py-2 text-[0.8125rem] text-destructive">{note}</p>}
            <DialogFooter className="items-center">
              <span className="mr-auto text-[0.8125rem] text-muted-foreground">
                {list.length ? `${full(list.length)} keywords · ${usd(cost)} now` : ""}
              </span>
              <DialogClose asChild>
                <Button type="button" variant="ghost">Cancel</Button>
              </DialogClose>
              <Button type="submit" disabled={busy || !list.length}>
                {busy ? "Adding…" : "Track keywords"}
              </Button>
            </DialogFooter>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

interface Check { position: number | null; url: string | null; depth: number; top: { position: number; domain: string; url: string; title: string | null }[]; features: string[]; checked_at: string }

function KeywordDetail({ id, navigate }: { id: string; navigate: Navigate }) {
  const { status, setError } = useApp();
  const cadence = status?.settings.rank_cadence ?? "daily";
  const { data } = useLoad<{ keyword: Tracked; project: ProjectCard | null; checks: Check[]; total: number }>(`/api/keywords/${id}?limit=180`);
  const [confirming, setConfirming] = useState(false);
  if (!data) return <PageBody><Skeleton rows={10} /></PageBody>;
  const k = data.keyword;
  const back = () => navigate(link("/ranks", { project: k.project_id }));
  const checks = [...data.checks].reverse();
  const last = data.checks[0];
  const remove = async () => {
    try {
      await api("DELETE", `/api/keywords/${k.id}`);
      back();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" onClick={back} aria-label="Back to the rank tracker" className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
                  <ArrowLeft className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Back to the rank tracker</TooltipContent>
            </Tooltip>
            {k.keyword}
          </span>
        }
        meta={data.project?.domain}
      >
        <Button variant="ghost" onClick={() => navigate(link("/keywords", { q: k.keyword, loc: k.location_code, lang: k.language_code }))}>Research keyword</Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Stop tracking" onClick={() => setConfirming(true)}>
              <Trash2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Stop tracking</TooltipContent>
        </Tooltip>
      </PageHeader>
      <PageBody>
        <Tiles>
          <Tile label="Position now" value={k.position ?? (k.checked_at ? "–" : "…")} change={k.position !== null && k.previous_position !== null ? k.previous_position - k.position : null} changeLabel="since last check" />
          <Tile label="Best position" value={k.best_position ?? "–"} />
          <Tile label="Monthly searches" value={n(k.volume)} />
          <Tile label="Difficulty" value={k.kd ?? "–"} />
        </Tiles>
        <section className="flex flex-col gap-3">
          <SectionTitle hint={`${full(data.total)} checks · last ${ago(k.checked_at)}`}>Position over time</SectionTitle>
          {checks.length >= 2 ? (
            <LineChart points={checks.map((c) => ({ label: when(c.checked_at), value: c.position }))} format={(v) => String(Math.round(v))} invert />
          ) : (
            <p className="text-[0.8125rem] text-muted-foreground">The line appears after the second check.</p>
          )}
        </section>
        {last && (
          <section className="flex flex-col gap-3">
            <SectionTitle hint={`Google's results at the last check, ${when(last.checked_at)}`}>Who ranks</SectionTitle>
            {last.features.length > 0 && <div className="flex flex-wrap gap-1.5">{last.features.filter((f) => f !== "organic").map((f) => <Chip key={f}>{f.replace(/_/g, " ")}</Chip>)}</div>}
            <Table
              columns={[
                { key: "p", label: "#", numeric: true, className: "w-10", render: (r) => r.position },
                { key: "page", label: "Page", className: "max-w-[36rem]", render: (r) => (
                  <span className="flex min-w-0 flex-col leading-4">
                    <Out href={r.url} className="truncate font-medium">{r.title || r.url}</Out>
                    <span className="truncate text-[0.75rem] text-muted-foreground">{r.domain}</span>
                  </span>
                ) },
              ]}
              rows={last.top}
              rowKey={(r) => `${r.position}|${r.url}`}
            />
          </section>
        )}
        {k.task_id && <p className="text-[0.8125rem] text-muted-foreground">A check is running now; the next result arrives within minutes.</p>}
        {!k.task_id && k.checked_at && cadence !== "off" && (
          <p className="text-[0.8125rem] text-muted-foreground">Next check {until(new Date(Date.parse(k.checked_at) + (cadence === "weekly" ? 7 : 1) * 86_400_000).toISOString())}.</p>
        )}
      </PageBody>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-sm">
          <DialogBody>
            <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void remove(); }}>
              <DialogHeader>
                <DialogTitle>Stop tracking “{k.keyword}”?</DialogTitle>
                <DialogDescription>Its {full(data.total)} saved checks are deleted with it.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="ghost">Cancel</Button>
                </DialogClose>
                <Button type="submit" variant="destructive">Stop tracking</Button>
              </DialogFooter>
            </form>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
