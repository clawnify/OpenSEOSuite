import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Download, Pencil, Plus, RefreshCw, Trash2, Upload } from "lucide-react";
import { lookupCost } from "../../shared/price";
import { api, ApiError, qs } from "@/api";
import { useApp } from "@/context";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate, type Route } from "@/hooks/use-router";
import { compact, full, money, plural, usd, when } from "@/lib/format";
import { MarketLabel, useSelection } from "@/components/lists";
import { MarketPicker } from "@/components/market";
import { useDebounced } from "@/components/report";
import { Difficulty, EmptyState, Filter, Intent, PageBody, PageHeader, Pager, Skeleton, Table, Toolbar, YearTrend, n, type Column } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { KeywordList, ListKeyword, ListSummary, ListTotals } from "@/types";

type ListsRoute = Extract<Route, { name: "lists" }>;

const PAGE = 50;
/** Keywords sent per request when adding typed ones; the server looks up at most 7,000 a call. */
const SEND = 5000;
const MAX_TYPED = 50_000;

const INTENTS = [
  { value: "", label: "Any intent" },
  { value: "informational", label: "Informational" },
  { value: "commercial", label: "Commercial" },
  { value: "transactional", label: "Transactional" },
  { value: "navigational", label: "Navigational" },
];

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

export function ListsPage({ route, navigate }: { route: ListsRoute; navigate: Navigate }) {
  return route.id ? <ListDetail key={route.id} id={route.id} navigate={navigate} /> : <ListIndex navigate={navigate} />;
}

// ── All lists ──────────────────────────────────────────────────────

function ListIndex({ navigate }: { navigate: Navigate }) {
  const [page, setPage] = useState(1);
  const { data } = useLoad<{ lists: ListSummary[]; total: number }>(`/api/lists${qs({ page, limit: PAGE })}`);
  const [creating, setCreating] = useState(false);
  const columns: Column<ListSummary>[] = [
    { key: "name", label: "List", render: (r) => <span className="font-medium">{r.name}</span> },
    { key: "market", label: "Market", className: "text-muted-foreground", render: (r) => <MarketLabel loc={r.location_code} lang={r.language_code} /> },
    { key: "keywords", label: "Keywords", numeric: true, render: (r) => full(r.keywords) },
    { key: "volume", label: "Searches a month", numeric: true, render: (r) => compact(r.volume) },
    { key: "updated_at", label: "Changed", numeric: true, className: "text-muted-foreground", render: (r) => when(r.updated_at) },
  ];
  const create = (
    <Button onClick={() => setCreating(true)}>
      <Plus className="size-4" aria-hidden />
      New list
    </Button>
  );
  return (
    <>
      <PageHeader title="Keyword lists" meta={data?.total ? full(data.total) : undefined}>{create}</PageHeader>
      <PageBody>
        {!data ? (
          <Skeleton rows={6} />
        ) : !data.total ? (
          <EmptyState
            title="No keyword lists yet"
            detail="Tick keywords in Keywords explorer, or in a site's Organic keywords or Content gap, and add them to a list for free. Or start a list here and paste your own."
            action={create}
          />
        ) : (
          <>
            <Table columns={columns} rows={data.lists} rowKey={(r) => r.id} onRow={(r) => navigate(link("/lists", { id: r.id }))} />
            <Pager page={page} limit={PAGE} total={data.total} onPage={setPage} />
          </>
        )}
      </PageBody>
      <NewList open={creating} onOpenChange={setCreating} onCreated={(l) => navigate(link("/lists", { id: l.id }))} />
    </>
  );
}

function NewList({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (l: KeywordList) => void }) {
  const { status } = useApp();
  const [name, setName] = useState("");
  const [market, setMarket] = useState<{ loc?: number; lang?: string }>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setName("");
      setNote(null);
      setMarket({});
    }
  }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const r = await api<{ list: KeywordList }>("POST", "/api/lists", {
        name: name.trim(),
        location_code: market.loc ?? status?.settings.location_code,
        language_code: market.lang ?? status?.settings.language_code,
      });
      onOpenChange(false);
      onCreated(r.list);
    } catch (err) {
      setNote(message(err));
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
              <DialogTitle>New keyword list</DialogTitle>
              <DialogDescription>A list holds keywords for one market, so its volumes and difficulty are that country's.</DialogDescription>
            </DialogHeader>
            <Field label="Name" htmlFor="list-name">
              <Input id="list-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Comparison pages" autoFocus />
            </Field>
            <Field label="Market">
              <MarketPicker loc={market.loc} lang={market.lang} onChange={(loc, lang) => setMarket({ loc, lang })} />
            </Field>
            {note && <p className="rounded-sm bg-destructive-tint px-3 py-2 text-[0.8125rem] text-destructive">{note}</p>}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">Cancel</Button>
              </DialogClose>
              <Button type="submit" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create list"}</Button>
            </DialogFooter>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

// ── One list ───────────────────────────────────────────────────────

interface Head {
  list: KeywordList;
  totals: ListTotals;
  refresh_estimate: number;
  per_call: number;
}

function ListDetail({ id, navigate }: { id: string; navigate: Navigate }) {
  const { setError, confirmSpend, refresh: refreshStatus } = useApp();
  const head = useLoad<Head>(`/api/lists/${id}`);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "volume", dir: "desc" });
  const [intent, setIntent] = useState("");
  const [text, setText] = useState("");
  const search = useDebounced(text);
  useEffect(() => setPage(1), [search, intent, sort]);
  const body = useLoad<{ rows: ListKeyword[]; total: number }>(
    `/api/lists/${id}/keywords${qs({ page, limit: PAGE, sort: sort.key, dir: sort.dir, intent: intent || undefined, search: search || undefined })}`,
  );
  const sel = useSelection(id);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [working, setWorking] = useState<string | null>(null);

  const reload = () => {
    void head.reload();
    void body.reload();
  };

  if (!head.data) return <PageBody><Skeleton rows={10} /></PageBody>;
  const { list, totals } = head.data;
  const filtered = !!(search || intent);

  const refreshNumbers = async () => {
    const ok = await confirmSpend(
      `Read the numbers of ${plural(totals.keywords, "keyword")} again`,
      head.data!.refresh_estimate,
      "Volume, difficulty, CPC, intent and the 12-month trend, looked up at DataForSEO 700 keywords a request.",
    );
    if (!ok) return;
    let since: string | undefined;
    setWorking("Reading numbers…");
    try {
      for (let i = 0; i < 20; i++) {
        const r = await api<{ remaining: number; error: string | null; since: string }>("POST", `/api/lists/${id}/refresh`, { since, confirm: true });
        since = r.since;
        if (r.error) {
          setError(`Some numbers could not be read: ${r.error}`);
          break;
        }
        if (!r.remaining) break;
        setWorking(`Reading numbers… ${full(r.remaining)} left`);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setWorking(null);
      reload();
      void refreshStatus();
    }
  };

  const removePicked = async () => {
    try {
      await api("POST", `/api/lists/${id}/keywords/remove`, { keywords: [...sel.picked] });
      sel.clear();
      reload();
    } catch (e) {
      setError(message(e));
    }
  };

  const columns: Column<ListKeyword>[] = [
    { key: "keyword", label: "Keyword", sortable: true, render: (r) => <span className="font-medium">{r.keyword}</span> },
    { key: "intent", label: "Intent", render: (r) => <Intent value={r.intent} /> },
    { key: "volume", label: "Volume", numeric: true, sortable: true, render: (r) => n(r.volume) },
    { key: "kd", label: "KD", numeric: true, sortable: true, render: (r) => <Difficulty kd={r.kd} /> },
    { key: "cpc", label: "CPC", numeric: true, sortable: true, render: (r) => money(r.cpc) },
    { key: "trend", label: "YoY", numeric: true, sortable: true, render: (r) => <YearTrend change={r.trend} months={r.months} /> },
    {
      key: "checked_at", label: "Numbers from", numeric: true, sortable: true, className: "text-muted-foreground",
      render: (r) => (r.checked_at ? when(r.checked_at) : <span className="text-faint">Not looked up</span>),
    },
  ];

  return (
    <>
      <PageHeader title={list.name} meta={<MarketLabel loc={list.location_code} lang={list.language_code} />}>
        {working ? (
          <span className="shimmer-text text-[0.8125rem]">{working}</span>
        ) : (
          <>
            <Button variant="ghost" size="icon" aria-label="Rename list" onClick={() => setRenaming(true)}><Pencil className="size-4" /></Button>
            <Button variant="ghost" size="icon" aria-label="Delete list" onClick={() => setDeleting(true)}><Trash2 className="size-4" /></Button>
            {totals.keywords > 0 && (
              <>
                <Button variant="secondary" asChild>
                  <a href={`/api/lists/${id}/export.csv`} download>
                    <Download className="size-4" aria-hidden />
                    Export CSV
                  </a>
                </Button>
                <Button variant="secondary" onClick={() => void refreshNumbers()}>
                  <RefreshCw className="size-4" aria-hidden />
                  Refresh numbers
                </Button>
              </>
            )}
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              Add keywords
            </Button>
          </>
        )}
      </PageHeader>
      <PageBody>
        {!totals.keywords ? (
          <EmptyState
            title="This list is empty"
            detail="Paste or upload keywords to look up their volume and difficulty, or tick keywords in Keywords explorer or a site's Organic keywords and add them here for free."
            action={<Button onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden />Add keywords</Button>}
          />
        ) : (
          <>
            <p className="text-[0.875rem] text-muted-foreground">
              <span className="tabular font-semibold text-foreground">{full(totals.keywords)}</span> keywords,{" "}
              <span className="tabular font-semibold text-foreground">{compact(totals.volume)}</span> searches a month together
              {totals.kd !== null && <>, average difficulty <span className="tabular font-semibold text-foreground">{totals.kd}</span></>}.{" "}
              {totals.unchecked > 0
                ? `${plural(totals.unchecked, "keyword has", "keywords have")} no numbers yet: Refresh numbers looks them up.`
                : totals.oldest && totals.oldest.slice(0, 10) !== totals.newest?.slice(0, 10)
                  ? `Numbers read between ${when(totals.oldest)} and ${when(totals.newest)}.`
                  : `Numbers read ${when(totals.oldest)}.`}
            </p>
            <Toolbar
              right={
                sel.picked.size ? (
                  <>
                    <span className="tabular font-medium text-foreground">{plural(sel.picked.size, "keyword")} selected</span>
                    <Button size="sm" variant="destructive" onClick={() => void removePicked()}>Remove from list</Button>
                    <Button size="sm" variant="ghost" onClick={sel.clear}>Clear</Button>
                  </>
                ) : filtered && body.data ? (
                  `${full(body.data.total)} match`
                ) : undefined
              }
            >
              <Filter value={text} onChange={setText} placeholder="Filter keywords" />
              <Select label="Intent" options={INTENTS} value={intent} onChange={setIntent} />
            </Toolbar>
            {!body.data ? (
              <Skeleton rows={8} />
            ) : (
              <>
                <Table
                  columns={columns}
                  rows={body.data.rows}
                  rowKey={(r) => r.keyword}
                  sort={sort.key}
                  dir={sort.dir}
                  onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === "desc" ? "asc" : "desc" }))}
                  onRow={(r) => navigate(link("/keywords", { q: r.keyword, loc: list.location_code, lang: list.language_code }))}
                  selected={sel.picked}
                  onSelect={sel.select}
                  empty={<EmptyState title="No keyword matches the filter" />}
                />
                <Pager page={page} limit={PAGE} total={body.data.total} onPage={setPage} />
              </>
            )}
          </>
        )}
      </PageBody>
      <AddKeywords list={list} open={adding} onOpenChange={setAdding} onDone={() => { reload(); void refreshStatus(); }} />
      <RenameList list={list} open={renaming} onOpenChange={setRenaming} onDone={reload} />
      <DeleteList list={list} count={totals.keywords} open={deleting} onOpenChange={setDeleting} onDone={() => navigate("/lists")} />
    </>
  );
}

// ── Adding typed or uploaded keywords ──────────────────────────────

interface Added {
  added: number;
  already: number;
  no_data: number;
  not_looked_up: number;
  refused: { keyword: string; reason: string }[];
  refused_count: number;
  over: number;
  cost: number;
  error: string | null;
}

const HEADERS = new Set(["keyword", "keywords", "query", "queries", "search term", "term"]);

/** The first cell of a CSV or TSV line, unquoted. */
function firstCell(line: string): string {
  const s = line.trim();
  if (s.startsWith('"')) {
    let out = "";
    for (let i = 1; i < s.length; i++) {
      if (s[i] === '"') {
        if (s[i + 1] === '"') {
          out += '"';
          i++;
        } else break;
      } else out += s[i];
    }
    return out;
  }
  return s.split(/[,;\t]/)[0];
}

/** One keyword per line from a pasted block: lowercased, spaces collapsed, duplicates and a header row dropped. */
function keywordsIn(text: string): string[] {
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const k = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (k && !HEADERS.has(k)) seen.add(k);
  }
  return [...seen];
}

/** A file's text, read as UTF-16 when it starts with that byte-order mark (some SEO tools export so). */
async function fileText(f: File): Promise<string> {
  const buf = new Uint8Array(await f.arrayBuffer());
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf);
  return new TextDecoder("utf-8").decode(buf);
}

function AddKeywords({ list, open, onOpenChange, onDone }: { list: KeywordList; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [result, setResult] = useState<Added | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const all = useMemo(() => keywordsIn(text), [text]);
  const typed = all.slice(0, MAX_TYPED);
  const cost = lookupCost(typed.length);

  useEffect(() => {
    if (open) {
      setResult(null);
      setNote(null);
    }
  }, [open]);

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > 10_000_000) {
      setNote("That file is over 10 MB. Split it, or keep only the keyword column.");
      return;
    }
    const lines = (await fileText(f)).split(/\r?\n/);
    const csv = /\.(csv|tsv)$/i.test(f.name);
    const picked = (csv ? lines.map(firstCell) : lines).join("\n");
    setText((t) => (t.trim() ? `${t.trimEnd()}\n${picked}` : picked));
    setNote(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!typed.length) return;
    setNote(null);
    const acc: Added = { added: 0, already: 0, no_data: 0, not_looked_up: 0, refused: [], refused_count: 0, over: 0, cost: 0, error: null };
    try {
      for (let i = 0; i < typed.length; i += SEND) {
        setBusy(typed.length > SEND ? `Looking up ${full(Math.min(i + SEND, typed.length))} of ${full(typed.length)}…` : "Looking up…");
        const r = await api<Added>("POST", `/api/lists/${list.id}/keywords`, { keywords: typed.slice(i, i + SEND), confirm: true });
        acc.added += r.added;
        acc.already += r.already;
        acc.no_data += r.no_data;
        acc.not_looked_up += r.not_looked_up;
        acc.refused.push(...r.refused);
        acc.refused_count += r.refused_count;
        acc.over += r.over;
        acc.cost += r.cost;
        if (r.error) {
          acc.error = r.error;
          acc.not_looked_up += typed.length - Math.min(i + SEND, typed.length);
          break;
        }
      }
      setResult(acc);
      setText("");
      onDone();
    } catch (err) {
      if (acc.added) {
        setResult({ ...acc, error: message(err) });
        onDone();
      } else setNote(message(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogBody>
          {result ? (
            <div className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>{result.added ? `Added ${full(result.added)} to “${list.name}”` : `Nothing new for “${list.name}”`}</DialogTitle>
                <DialogDescription>{result.cost ? `${usd(result.cost)} at DataForSEO.` : "Nothing was looked up, so nothing was spent."}</DialogDescription>
              </DialogHeader>
              <ul className="flex flex-col gap-1.5 text-[0.875rem]">
                {result.already > 0 && <li>{result.already === 1 ? "1 keyword was already in the list and kept as it was." : `${full(result.already)} keywords were already in the list and kept as they were.`}</li>}
                {result.no_data > 0 && <li>{plural(result.no_data, "keyword has", "keywords have")} no data at DataForSEO for this market, so {result.no_data === 1 ? "it was" : "they were"} saved without numbers.</li>}
                {result.not_looked_up > 0 && (
                  <li className="text-destructive">
                    {plural(result.not_looked_up, "keyword was", "keywords were")} not looked up{result.error ? `: ${result.error.replace(/\.+$/, "")}` : ""}. Saved ones can be looked up later with Refresh numbers.
                  </li>
                )}
                {result.over > 0 && <li>{plural(result.over, "keyword was", "keywords were")} over the limit for one request. Add them again.</li>}
                {result.refused_count > 0 && (
                  <li>
                    {plural(result.refused_count, "keyword", "keywords")} can't be looked up and {result.refused_count === 1 ? "was" : "were"} left out:
                    <ul className="mt-1 flex max-h-40 flex-col gap-0.5 overflow-y-auto rounded-sm bg-secondary px-3 py-2 text-[0.8125rem]">
                      {result.refused.map((x) => (
                        <li key={x.keyword} className="flex gap-2">
                          <span className="min-w-0 flex-1 truncate">{x.keyword}</span>
                          <span className="shrink-0 text-muted-foreground">{x.reason}</span>
                        </li>
                      ))}
                      {result.refused_count > result.refused.length && <li className="text-muted-foreground">and {full(result.refused_count - result.refused.length)} more</li>}
                    </ul>
                  </li>
                )}
              </ul>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setResult(null)}>Add more</Button>
                <DialogClose asChild>
                  <Button type="button">Done</Button>
                </DialogClose>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Add keywords to “{list.name}”</DialogTitle>
                <DialogDescription>
                  One per line, or upload a .txt file or a .csv with the keywords in its first column. New ones are looked up at DataForSEO for volume, difficulty, CPC and intent; ones already in the list are skipped for free.
                </DialogDescription>
              </DialogHeader>
              <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={9} placeholder={"crm for plumbers\nplumbing job software"} aria-label="Keywords" autoFocus />
              <input ref={file} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" className="hidden" onChange={(e) => void upload(e)} />
              {all.length > MAX_TYPED && <p className="text-[0.8125rem] text-muted-foreground">Only the first {full(MAX_TYPED)} are added at once.</p>}
              {note && <p className="rounded-sm bg-destructive-tint px-3 py-2 text-[0.8125rem] text-destructive">{note}</p>}
              <DialogFooter className="items-center">
                <Button type="button" variant="ghost" onClick={() => file.current?.click()} className="mr-auto">
                  <Upload className="size-4" aria-hidden />
                  Upload file
                </Button>
                <DialogClose asChild>
                  <Button type="button" variant="ghost">Cancel</Button>
                </DialogClose>
                <Button type="submit" disabled={!!busy || !typed.length}>
                  {busy ?? (typed.length ? `Look up ${plural(typed.length, "keyword")} · up to ${usd(cost)}` : "Look up keywords")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

// ── Rename and delete ──────────────────────────────────────────────

function RenameList({ list, open, onOpenChange, onDone }: { list: KeywordList; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const { setError } = useApp();
  const [name, setName] = useState(list.name);
  useEffect(() => {
    if (open) setName(list.name);
  }, [open, list.name]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("PATCH", `/api/lists/${list.id}`, { name: name.trim() });
      onOpenChange(false);
      onDone();
    } catch (err) {
      setError(message(err));
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogBody>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Rename list</DialogTitle>
            </DialogHeader>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} aria-label="List name" autoFocus />
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">Cancel</Button>
              </DialogClose>
              <Button type="submit" disabled={!name.trim() || name.trim() === list.name}>Rename</Button>
            </DialogFooter>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function DeleteList({ list, count, open, onOpenChange, onDone }: { list: KeywordList; count: number; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const { setError } = useApp();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      await api("DELETE", `/api/lists/${list.id}`);
      onOpenChange(false);
      onDone();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogBody>
          <div className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Delete “{list.name}”?</DialogTitle>
              <DialogDescription>
                {count ? `Its ${plural(count, "keyword")} and their numbers go with it. ` : ""}The reports they came from stay saved.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">Cancel</Button>
              </DialogClose>
              <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : "Delete list"}</Button>
            </DialogFooter>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
