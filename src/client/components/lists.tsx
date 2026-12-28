import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Check, ListPlus, Plus } from "lucide-react";
import { api, ApiError, qs } from "@/api";
import { useApp } from "@/context";
import { useLoad } from "@/hooks/use-load";
import { link, type Navigate } from "@/hooks/use-router";
import { full, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { KeywordList, ListSummary, Market, ReportMeta } from "@/types";
import { Flag } from "./flag";
import { Button } from "./ui/button";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";

// One read of the markets per page load, shared by every label on the page.
let marketsOnce: Promise<Market[]> | null = null;
function useMarkets() {
  const [markets, setMarkets] = useState<Market[] | null>(null);
  useEffect(() => {
    let live = true;
    marketsOnce ??= api<{ markets: Market[] }>("GET", "/api/markets?limit=100").then(
      (d) => d.markets,
      () => {
        marketsOnce = null;
        return [];
      },
    );
    void marketsOnce.then((m) => live && setMarkets(m));
    return () => {
      live = false;
    };
  }, []);
  return markets;
}

/** Country and language names for a market code, from the markets DataForSEO covers. */
export function useMarketName() {
  const markets = useMarkets();
  return useCallback(
    (loc: number, lang: string) => {
      const m = markets?.find((x) => x.location_code === loc);
      if (!markets) return { name: "", iso: null as string | null };
      if (!m) return { name: `${loc} · ${lang}`, iso: null as string | null };
      const l = m.languages.find((x) => x.code === lang);
      return { name: m.languages.length > 1 && l ? `${m.name} · ${l.name}` : m.name, iso: m.iso };
    },
    [markets],
  );
}

export function MarketLabel({ loc, lang }: { loc: number; lang: string }) {
  const name = useMarketName();
  const m = name(loc, lang);
  if (!m.name) return <span className="inline-block h-3 w-24 animate-pulse rounded-sm bg-secondary" aria-busy="true" />;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Flag iso={m.iso} />
      <span className="truncate">{m.name}</span>
    </span>
  );
}

/** Ticked rows of one report: cleared when the report changes. */
export function useSelection(scope: string | null | undefined) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setPicked(new Set()), [scope]);
  const select = useCallback((keys: string[], on: boolean) => {
    setPicked((s) => {
      const next = new Set(s);
      for (const k of keys) on ? next.add(k) : next.delete(k);
      return next;
    });
  }, []);
  const clear = useCallback(() => setPicked(new Set()), []);
  return { picked, select, clear };
}

/**
 * The line above a keyword table: its own hint until rows are ticked, then
 * how many and "Add to list". Adding keeps the report's numbers, so it is free.
 */
export function AddToListBar({ report, picked, clear, navigate, children }: {
  report: ReportMeta;
  picked: ReadonlySet<string>;
  clear: () => void;
  navigate: Navigate;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // What was ticked when the dialog opened: adding clears the ticks, the dialog still reports on them.
  const [keywords, setKeywords] = useState<string[]>([]);
  return (
    <>
      {picked.size ? (
        <div className="flex min-h-7 flex-wrap items-center gap-2 text-[0.8125rem]">
          <span className="tabular font-medium">{plural(picked.size, "keyword")} selected</span>
          <Button
            size="sm"
            onClick={() => {
              setKeywords([...picked]);
              setOpen(true);
            }}
          >
            <ListPlus className="size-4" aria-hidden />
            Add to list
          </Button>
          <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>
        </div>
      ) : (
        <div className="flex min-h-7 items-center text-[0.8125rem] text-muted-foreground">{children}</div>
      )}
      <AddToList open={open} onOpenChange={setOpen} report={report} keywords={keywords} navigate={navigate} onAdded={clear} />
    </>
  );
}

function AddToList({ open, onOpenChange, report, keywords, navigate, onAdded }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  report: ReportMeta;
  keywords: string[];
  navigate: Navigate;
  onAdded: () => void;
}) {
  const { status } = useApp();
  const loc = report.location_code ?? status?.settings.location_code ?? 2840;
  const lang = report.language_code ?? status?.settings.language_code ?? "en";
  const { data } = useLoad<{ lists: ListSummary[] }>(open ? `/api/lists${qs({ location_code: loc, language_code: lang, limit: 100 })}` : null);
  const lists = useMemo(() => data?.lists ?? [], [data]);
  const [choice, setChoice] = useState<string>("new");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [done, setDone] = useState<{ list: KeywordList; added: number; skipped: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setDone(null);
    setNote(null);
    setName(report.subject);
  }, [open, report.subject]);
  useEffect(() => setChoice(lists.length ? lists[0].id : "new"), [lists]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      const list =
        choice === "new"
          ? (await api<{ list: KeywordList }>("POST", "/api/lists", { name: name.trim() || report.subject, location_code: loc, language_code: lang })).list
          : (lists.find((l) => l.id === choice) as KeywordList);
      const r = await api<{ added: number; skipped: number }>("POST", `/api/lists/${list.id}/keywords`, { report_id: report.id, keywords });
      setDone({ list, added: r.added, skipped: r.skipped });
      onAdded();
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
          {done ? (
            <div className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>{done.added ? `Added ${full(done.added)} to “${done.list.name}”` : `Nothing new for “${done.list.name}”`}</DialogTitle>
                <DialogDescription>
                  {done.skipped ? (done.skipped === 1 ? "1 keyword was already there and kept as it was. " : `${full(done.skipped)} keywords were already there and kept as they were. `) : ""}
                  Their numbers come from this report, so adding them was free.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="ghost">Close</Button>
                </DialogClose>
                <Button type="button" onClick={() => navigate(link("/lists", { id: done.list.id }))}>Open list</Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Add {plural(keywords.length, "keyword")} to a list</DialogTitle>
                <DialogDescription>Free: the numbers come from this report.</DialogDescription>
                <p className="text-[0.8125rem] text-muted-foreground">
                  <MarketLabel loc={loc} lang={lang} />
                </p>
              </DialogHeader>
              <div role="radiogroup" aria-label="List" className="flex max-h-64 flex-col gap-1 overflow-y-auto">
                {lists.map((l) => (
                  <Choice key={l.id} on={choice === l.id} onPick={() => setChoice(l.id)}>
                    <span className="min-w-0 flex-1 truncate font-medium">{l.name}</span>
                    <span className="tabular shrink-0 text-muted-foreground">{full(l.keywords)}</span>
                  </Choice>
                ))}
                <Choice on={choice === "new"} onPick={() => setChoice("new")}>
                  <Plus className="size-4 text-muted-foreground" aria-hidden />
                  <span className="font-medium">New list</span>
                </Choice>
              </div>
              {choice === "new" && <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} aria-label="List name" placeholder="List name" autoFocus />}
              {note && <p className="rounded-sm bg-destructive-tint px-3 py-2 text-[0.8125rem] text-destructive">{note}</p>}
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="ghost">Cancel</Button>
                </DialogClose>
                <Button type="submit" disabled={busy || (choice === "new" && !name.trim())}>{busy ? "Adding…" : "Add to list"}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

/** One row of a pick-one list: the picked row is ink-ticked on a tint. */
function Choice({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-sm px-3 text-left text-[0.875rem] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        on ? "bg-secondary shadow-edge" : "hover:bg-secondary/60",
      )}
    >
      {children}
      <Check className={cn("ml-auto size-4 shrink-0", on ? "opacity-100" : "opacity-0")} aria-hidden />
    </button>
  );
}
