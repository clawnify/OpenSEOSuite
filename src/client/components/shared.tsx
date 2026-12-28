import { createContext, useContext, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { cn, colorClasses, type ColorToken } from "@/lib/utils";
import { compact, signed } from "@/lib/format";
import { Sparkline } from "./charts";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { Checkbox } from "./ui/checkbox";

/** A quiet status label. The tone is the state's, never decoration. */
export function Pill({ tone, children, className }: { tone: ColorToken; children: ReactNode; className?: string }) {
  const c = colorClasses(tone);
  return <span className={cn("inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[0.8125rem] font-medium leading-5", c.bg, c.text, className)}>{children}</span>;
}

/** A fact, not a signal: a gray chip. */
export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex h-5 shrink-0 items-center rounded-full bg-secondary px-2 text-[0.8125rem] leading-5 text-foreground", className)}>{children}</span>;
}

/** Page toolbar: the title left (with a quiet detail), actions right. */
export function PageHeader({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-card px-4 py-1.5 md:px-6">
      <div className="flex min-w-0 items-baseline gap-2.5">
        <h1 className="truncate text-sm font-semibold">{title}</h1>
        {meta !== undefined && <span className="tabular truncate text-[0.8125rem] text-muted-foreground">{meta}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </header>
  );
}

/** Borderless empty state: one line and at most one action. */
export function EmptyState({ title, detail, action }: { title: string; detail?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-12 text-center">
      <p className="max-w-md font-medium">{title}</p>
      {detail && <p className="max-w-md text-[0.875rem] text-muted-foreground">{detail}</p>}
      {action}
    </div>
  );
}

/** The scrolling body of a page. */
export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-6 md:px-6", className)}>{children}</div>;
}

/** True inside a white card, so a table there stays bare instead of drawing a card of its own. */
const InCard = createContext(false);

/** A white card: an inset ring at the large radius. */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <InCard.Provider value>
      <section className={cn("rounded-md bg-card p-4 shadow-edge md:p-5", className)}>{children}</section>
    </InCard.Provider>
  );
}

/** A number tile: value first, its label under it, then the change and the trend. */
export function Tile({
  label, value, change, changeLabel, trend, invertTrend, hint, tone, bare,
}: {
  label: string;
  value: ReactNode;
  change?: number | null;
  changeLabel?: string;
  trend?: (number | null)[];
  invertTrend?: boolean;
  hint?: string;
  tone?: "success" | "danger" | "info";
  /** Inside a MetricStrip: no edge of its own, the strip's hairlines divide it. */
  bare?: boolean;
}) {
  const tint = tone === "success" ? "bg-success-tint" : tone === "danger" ? "bg-destructive-tint" : tone === "info" ? "bg-info-tint" : "bg-card";
  const body = (
    <div className={cn("flex min-w-0 flex-col gap-0.5", bare ? "px-4 py-3.5 md:px-5" : "rounded-md px-3.5 py-3 shadow-edge", tint)}>
      <span className="tabular truncate text-xl font-semibold tracking-[-0.01em]">{value}</span>
      <span className="truncate text-[0.8125rem] text-muted-foreground">{label}</span>
      <span className="flex h-4 items-center text-[0.75rem]">
        {change !== undefined && change !== null && change !== 0 ? (
          <span className={cn("tabular inline-flex items-center gap-0.5", (invertTrend ? change < 0 : change > 0) ? "text-success" : "text-destructive")}>
            {change > 0 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />}
            {signed(change).replace(/^[+−]/, "")}
            {changeLabel && <span className="text-muted-foreground"> {changeLabel}</span>}
          </span>
        ) : (
          <span className="text-faint">{change === 0 ? "No change" : ""}</span>
        )}
      </span>
      {trend && <Sparkline values={trend} invert={invertTrend} className="mt-1" />}
    </div>
  );
  if (!hint) return body;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div tabIndex={0} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</div>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

/** One white strip of figures on the canvas, split by hairlines rather than boxed one by one. */
export function MetricStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 overflow-hidden rounded-md bg-card shadow-edge md:grid-cols-3 xl:grid-cols-6 [&>*]:-ml-px [&>*]:-mt-px [&>*]:border-l [&>*]:border-t [&>*]:border-rule", className)}>
      {children}
    </div>
  );
}

/** A white card on the canvas with its title row ruled off from the content. */
export function Panel({ title, hint, action, children, className }: { title: ReactNode; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <InCard.Provider value>
    <section className={cn("flex min-w-0 flex-col rounded-md bg-card shadow-edge", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-rule px-4 py-3 md:px-5">
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </header>
      <div className="flex flex-col gap-3 p-4 md:p-5">{children}</div>
    </section>
    </InCard.Provider>
  );
}

/** Ranges as rows: each row carries a tint bar as long as its share of the largest value. */
export function ShareRows({ rows, format }: { rows: { label: string; value: number }[]; format: (v: number) => string }) {
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="flex flex-col text-[0.8125rem]">
      <div className="flex h-7 items-center justify-between border-b border-border px-2 text-muted-foreground">
        <span>Range</span>
        <span className="flex gap-4"><span>Keywords</span><span className="w-10 text-right">Share</span></span>
      </div>
      {rows.map((r) => (
        <div key={r.label} className="relative flex h-8 items-center justify-between border-b border-rule px-2 last:border-b-0">
          <span aria-hidden className="absolute inset-y-1 left-0 rounded-sm bg-info-tint" style={{ width: `${(r.value / max) * 100}%` }} />
          <span className="relative">{r.label}</span>
          <span className="tabular relative flex gap-4">
            <span>{format(r.value)}</span>
            <span className="w-10 text-right text-muted-foreground">{total ? Math.round((r.value / total) * 100) : 0}%</span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function Tiles({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-2 gap-3 md:grid-cols-4", className)}>{children}</div>;
}

export interface Column<R> {
  key: string;
  label: string;
  numeric?: boolean;
  sortable?: boolean;
  className?: string;
  render: (row: R) => ReactNode;
}

/**
 * A data table on the white pane: a 32px header with a rule, 32px rows, numeric
 * columns right-aligned in tabular figures. Sorting happens on the server: a
 * header click asks for it.
 */
export function Table<R>({
  columns, rows, rowKey, sort, dir, onSort, onRow, empty, selected, onSelect,
}: {
  columns: Column<R>[];
  rows: R[];
  rowKey: (row: R, i: number) => string;
  sort?: string;
  dir?: "asc" | "desc";
  onSort?: (key: string) => void;
  onRow?: (row: R) => void;
  empty?: ReactNode;
  /** With onSelect, each row gets a tick box; the header's ticks the rows shown. */
  selected?: ReadonlySet<string>;
  onSelect?: (keys: string[], on: boolean) => void;
}) {
  const inCard = useContext(InCard);
  if (!rows.length && empty) return <>{empty}</>;
  const keys = rows.map((r, i) => rowKey(r, i));
  const picking = !!(selected && onSelect);
  const shown = picking ? keys.filter((k) => selected!.has(k)).length : 0;
  return (
    <div className={cn("overflow-x-auto", !inCard && "rounded-md bg-card px-4 shadow-edge")}>
      <table className="w-full text-[0.8125rem] leading-5">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            {picking && (
              <th scope="col" className="w-8 pl-0 pr-1">
                <Checkbox label="Select the rows shown" checked={shown === 0 ? false : shown === keys.length ? true : "mixed"} onChange={(on) => onSelect!(keys, on)} className="-ml-1.5" />
              </th>
            )}
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn("h-8 whitespace-nowrap px-3 font-medium first:pl-0 last:pr-0", c.numeric && "text-right", c.className)}
                aria-sort={sort === c.key ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                {c.sortable && onSort ? (
                  <button type="button" onClick={() => onSort(c.key)} className={cn("inline-flex items-center gap-1 hover:text-foreground", sort === c.key && "text-foreground")}>
                    {c.label}
                    {sort === c.key && (dir === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={keys[i]} onClick={onRow ? () => onRow(r) : undefined}
              className={cn("border-b border-rule transition-colors last:border-b-0 hover:bg-secondary/60", onRow && "cursor-pointer", picking && selected!.has(keys[i]) && "bg-secondary/60")}>
              {picking && (
                <td className="w-8 py-0.5 pl-0 pr-1">
                  <Checkbox label={`Select ${keys[i]}`} checked={selected!.has(keys[i])} onChange={(on) => onSelect!([keys[i]], on)} className="-ml-1.5" />
                </td>
              )}
              {columns.map((c) => (
                <td key={c.key} className={cn("h-8 max-w-[28rem] truncate px-3 py-1 first:pl-0 last:pr-0", c.numeric && "tabular text-right", c.className)}>{c.render(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Previous / next for a paged list, with where you are. */
export function Pager({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (total <= limit) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-end gap-2 text-[0.8125rem] text-muted-foreground">
      <span className="tabular">
        {((page - 1) * limit + 1).toLocaleString()}–{Math.min(total, page * limit).toLocaleString()} of {total.toLocaleString()}
      </span>
      <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} className="inline-flex size-7 items-center justify-center rounded-sm hover:bg-secondary disabled:opacity-40">
        <ChevronLeft className="size-4" />
      </button>
      <button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)} className="inline-flex size-7 items-center justify-center rounded-sm hover:bg-secondary disabled:opacity-40">
        <ChevronRight className="size-4" />
      </button>
    </nav>
  );
}

/** Loading is the shape of the answer: shimmering rows. */
export function Skeleton({ rows = 6, label }: { rows?: number; label?: string }) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      {label && <p className="shimmer-text text-[0.8125rem] text-muted-foreground">{label}</p>}
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-6 animate-pulse rounded-sm bg-secondary" style={{ width: `${90 - ((i * 13) % 35)}%` }} />
      ))}
    </div>
  );
}

const INTENT_TONE: Record<string, ColorToken> = { informational: "c0", commercial: "c1", transactional: "c8", navigational: "c6" };
export function Intent({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="text-faint">–</span>;
  return <Pill tone={INTENT_TONE[value] ?? "slate"}>{value[0].toUpperCase() + value.slice(1)}</Pill>;
}

/** Keyword difficulty: the number on a tint, green to amber to orange to red as it gets harder; squarer than a status pill. */
export function Difficulty({ kd }: { kd: number | null | undefined }) {
  if (kd === null || kd === undefined) return <span className="text-faint">–</span>;
  const tone: ColorToken = kd < 15 ? "success" : kd < 30 ? "warning" : kd < 50 ? "c4" : "danger";
  return <Pill tone={tone} className="tabular min-w-8 justify-center rounded-[0.3125rem] px-1.5">{kd}</Pill>;
}

/** A year's change in searches: a micro line of the last 12 months beside the percentage, green up and red down. */
export function YearTrend({ change, months }: { change: number | null; months?: (number | null)[] }) {
  const known = (months ?? []).filter((v): v is number => v !== null);
  const line = known.length >= 2;
  const label = line ? `Searches over the last 12 months, from ${known[0].toLocaleString()} to ${known[known.length - 1].toLocaleString()}` : undefined;
  return (
    // The number comes first so the row's text lines up with it; the line is drawn to its left.
    <span className="flex flex-row-reverse items-center gap-2" title={label}>
      <span className={cn("tabular min-w-[3.25rem] text-right", change === null ? "text-faint" : change > 0 ? "text-success" : change < 0 ? "text-destructive" : "")}>
        {change === null ? "–" : `${change > 0 ? "+" : ""}${change}%`}
      </span>
      {line && <Sparkline values={months!} zero className="h-4 w-12 text-muted-foreground" />}
    </span>
  );
}

/** A position with how it moved since the check before. Lower is better. */
export function Position({ now, before }: { now: number | null | undefined; before?: number | null }) {
  if (now === null || now === undefined) return <span className="text-faint">–</span>;
  const moved = before !== null && before !== undefined ? before - now : 0;
  return (
    <span className="tabular inline-flex items-center justify-end gap-1.5">
      {moved !== 0 && (
        <span className={cn("inline-flex items-center text-[0.75rem]", moved > 0 ? "text-success" : "text-destructive")}>
          {moved > 0 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />}
          {Math.abs(moved)}
        </span>
      )}
      {now}
    </span>
  );
}

export const n = (v: unknown) => compact(typeof v === "number" ? v : null);

/** An external link that opens in a new tab and does not open the row. */
export function Out({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className={cn("hover:underline", className)}>
      {children}
    </a>
  );
}

/** The report tabs under a page header: each is a link, the current one underlined. */
export function SubNav({ items, active, onPick }: { items: { id: string; label: string }[]; active: string; onPick: (id: string) => void }) {
  return (
    <nav aria-label="Reports" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-card px-4 md:px-6">
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          aria-current={i.id === active ? "page" : undefined}
          onClick={() => onPick(i.id)}
          className={cn(
            "-mb-px h-9 shrink-0 whitespace-nowrap border-b-2 px-2 text-[0.8125rem] font-medium transition-colors",
            i.id === active ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {i.label}
        </button>
      ))}
    </nav>
  );
}

/** A one-line search for what a page is about (a domain, a keyword), submitted with Enter or the button. */
export function SubjectForm({ value, placeholder, label, onSubmit, children }: { value: string; placeholder: string; label: string; onSubmit: (v: string) => void; children?: ReactNode }) {
  return (
    <form
      role="search"
      className="flex min-w-0 flex-1 flex-wrap items-center gap-2 md:flex-none"
      onSubmit={(e) => {
        e.preventDefault();
        const v = String(new FormData(e.currentTarget).get("subject") ?? "").trim();
        if (v) onSubmit(v);
      }}
    >
      <input
        key={value}
        name="subject"
        defaultValue={value}
        placeholder={placeholder}
        aria-label={label}
        className="h-7 min-w-0 flex-1 rounded-sm bg-card px-2.5 shadow-edge text-sm outline-none placeholder:text-faint focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring md:w-64"
      />
      {children}
      <button type="submit" className="sr-only">
        Search
      </button>
    </form>
  );
}

/** A quiet filter field above a table. */
export function Filter({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      className="h-7 w-full max-w-xs rounded-sm bg-card px-2.5 shadow-edge text-[0.8125rem] outline-none placeholder:text-faint focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring"
    />
  );
}

/** A row above a table: filters left, counts and view controls right. */
export function Toolbar({ children, right }: { children?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
      {right && <div className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground">{right}</div>}
    </div>
  );
}
