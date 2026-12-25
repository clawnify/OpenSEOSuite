import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/utils";

/** A 1.5px trend line: no dots, no axes. Fewer than two points draw nothing. `zero` scales from 0, so a steady series stays flat. */
export function Sparkline({ values, className, invert, zero }: { values: (number | null)[]; className?: string; invert?: boolean; zero?: boolean }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return <div className={cn("h-6", className)} aria-hidden />;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [zero ? Math.min(0, ...ys) : Math.min(...ys), Math.max(...ys)];
  const W = 100;
  const H = 24;
  const sx = (x: number) => (x1 === x0 ? W / 2 : ((x - x0) / (x1 - x0)) * W);
  const sy = (y: number) => {
    const t = y1 === y0 ? 0.5 : (y - y0) / (y1 - y0);
    return 2 + (invert ? t : 1 - t) * (H - 4);
  };
  const d = pts.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(2)},${sy(p[1]).toFixed(2)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={cn("h-6 w-full text-cat-0-solid", className)} aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Vertical bars with rounded tops, one per label. The last bar is solid and the
 * rest are a tint of the same hue, so the newest value stands out.
 */
export function Bars({ items, format, height = 120, categories }: {
  items: { label: string; value: number | null }[];
  format: (n: number) => string;
  height?: number;
  /** Bars are categories, not time: every bar labelled, none singled out. */
  categories?: boolean;
}) {
  const max = Math.max(1, ...items.map((i) => i.value ?? 0));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-end gap-[2px]" style={{ height }} role="img" aria-label={items.map((i) => `${i.label}: ${i.value === null ? "no data" : format(i.value)}`).join(", ")}>
        {items.map((i, n) => (
          <div key={i.label} className="group relative flex h-full min-w-0 flex-1 items-end">
            <div
              className={cn("w-full rounded-t-[0.25rem]", categories || n === items.length - 1 ? "bg-cat-0-solid" : "bg-cat-0-solid/30")}
              style={{ height: `${Math.max(i.value ? 2 : 0, ((i.value ?? 0) / max) * 100)}%` }}
            />
            <span className="pointer-events-none absolute -top-6 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-sm bg-foreground px-1.5 py-0.5 text-[0.75rem] text-background group-hover:block">
              {i.label}: {i.value === null ? "–" : format(i.value)}
            </span>
          </div>
        ))}
      </div>
      {categories ? (
        <div className="flex gap-[2px] text-[0.75rem] text-muted-foreground">
          {items.map((i) => (
            <span key={i.label} className="min-w-0 flex-1 truncate text-center">
              {i.label} <span className="tabular text-foreground">{i.value === null ? "–" : format(i.value)}</span>
            </span>
          ))}
        </div>
      ) : (
        <div className="flex justify-between text-[0.75rem] text-muted-foreground">
          <span>{items[0]?.label}</span>
          <span>{items.at(-1)?.label}</span>
        </div>
      )}
    </div>
  );
}

/** A line over time with its first and last labels. `invert` puts small numbers at the top (positions). */
export function LineChart({ points, format, invert, height = 140 }: { points: { label: string; value: number | null }[]; format: (n: number) => string; invert?: boolean; height?: number }) {
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (vals.length < 2) return <p className="text-[0.8125rem] text-muted-foreground">Not enough points for a line yet.</p>;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const W = 600;
  const H = height;
  const sx = (i: number) => (points.length === 1 ? W / 2 : (i / (points.length - 1)) * W);
  const sy = (v: number) => {
    const t = hi === lo ? 0.5 : (v - lo) / (hi - lo);
    return 8 + (invert ? t : 1 - t) * (H - 16);
  };
  const segs: string[] = [];
  let open = false;
  points.forEach((p, i) => {
    if (p.value === null) {
      open = false;
      return;
    }
    segs.push(`${open ? "L" : "M"}${sx(i).toFixed(1)},${sy(p.value).toFixed(1)}`);
    open = true;
  });
  const top = invert ? lo : hi;
  const bottom = invert ? hi : lo;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <div className="flex flex-col justify-between py-1 text-right text-[0.75rem] tabular-nums text-muted-foreground" style={{ height: H }}>
          <span>{format(top)}</span>
          <span>{format(bottom)}</span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="min-w-0 flex-1 text-cat-0-solid" style={{ height: H }} role="img"
          aria-label={points.map((p) => `${p.label}: ${p.value === null ? "none" : format(p.value)}`).join(", ")}>
          <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <path d={segs.join(" ")} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="flex justify-between pl-8 text-[0.75rem] text-muted-foreground">
        <span>{points[0]?.label}</span>
        <span>{points.at(-1)?.label}</span>
      </div>
    </div>
  );
}

/** A bar split into segments by count, each in its own category colour, with the legend under it. */
export function SegmentBar({ parts }: { parts: { label: string; value: number; tone: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-secondary">
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => <div key={p.label} className={cn("h-full first:rounded-l-full last:rounded-r-full", p.tone)} style={{ width: `${(p.value / total) * 100}%` }} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem]">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span className={cn("size-2 rounded-full", p.tone)} aria-hidden />
            {p.label} <span className="tabular-nums text-foreground">{p.value.toLocaleString()}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export interface TrendSeries {
  key: string;
  label: string;
  values: (number | null)[];
  /** The value as the readout shows it. */
  format: (n: number) => string;
  /** The value as an axis tick shows it. */
  tick: (n: number) => string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-01" as its short month and year. */
export function monthName(ym: string, withYear = true): string {
  const [y, m] = ym.split("-");
  const name = MONTHS[Number(m) - 1] ?? ym;
  return withYear ? `${name} ${y}` : name;
}

/** Clean ticks from 0 up past `max`: four or five steps of 1, 2, 2.5 or 5 times a power of ten. */
function ticks(max: number): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = 0; v < max + step / 2; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

/**
 * One measure over months on one axis from zero: a 2px line over a 10% wash,
 * hairline gridlines with clean ticks, every month named along the bottom and
 * the year under its first month and each January. Pointer or arrow keys move
 * a crosshair whose readout lists every series at that month.
 */
export function TrendChart({ months, series, active, height = 220 }: { months: string[]; series: TrendSeries[]; active: string; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const s = series.find((x) => x.key === active) ?? series[0];
  const vals = s.values;
  const ys = ticks(Math.max(0, ...vals.filter((v): v is number => v !== null)));
  const top = ys[ys.length - 1];
  const left = Math.max(28, ...ys.map((t) => s.tick(t).length * 7 + 10));
  const right = 18;
  const padTop = 10;
  const bottom = 36;
  const plotW = Math.max(1, width - left - right);
  const plotH = height - padTop - bottom;
  const n = months.length;
  const x = (i: number) => left + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => padTop + (1 - v / top) * plotH;
  const base = padTop + plotH;

  // Runs of consecutive months with a value: a missing month breaks the line.
  const runs: number[][] = [];
  vals.forEach((v, i) => {
    if (v === null) return;
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i);
    else runs.push([i]);
  });
  const line = runs.map((r) => r.map((i, k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(vals[i] as number).toFixed(1)}`).join("")).join("");
  const area = runs.filter((r) => r.length > 1).map((r) => `M${x(r[0]).toFixed(1)},${base}` + r.map((i) => `L${x(i).toFixed(1)},${y(vals[i] as number).toFixed(1)}`).join("") + `L${x(r[r.length - 1]).toFixed(1)},${base}Z`).join("");
  const lastIdx = vals.reduce<number | null>((acc, v, i) => (v === null ? acc : i), null);
  // Month names: every month when there is room, else every other one counted back from the newest.
  const gap = plotW / Math.max(1, n - 1);
  const every = gap < 34 ? Math.ceil(34 / gap) : 1;
  const labelled = new Set(months.map((_, i) => i).filter((i) => (n - 1 - i) % every === 0));
  // A year goes under the first named month of each year; one too close to the next year's is dropped.
  const starts = [...labelled].filter((i, k, all) => k === 0 || months[i].slice(0, 4) !== months[all[k - 1]].slice(0, 4));
  const years = new Set(starts.filter((i, k) => k === starts.length - 1 || x(starts[k + 1]) - x(i) >= 48));

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left - left) / plotW) * (n - 1));
    setAt(Math.min(n - 1, Math.max(0, i)));
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const d = e.key === "ArrowLeft" ? -1 : 1;
      setAt((cur) => Math.min(n - 1, Math.max(0, (cur ?? n - 1) + (cur === null ? 0 : d))));
    } else if (e.key === "Escape") setAt(null);
  };

  const shown = at ?? null;
  const tipLeft = shown === null ? 0 : x(shown);
  const flip = tipLeft > width - 190;

  return (
    <div
      ref={box}
      className="relative select-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ height }}
      tabIndex={0}
      role="img"
      aria-label={`${s.label} by month: ` + months.map((m, i) => `${monthName(m)} ${vals[i] === null ? "no data" : s.format(vals[i] as number)}`).join(", ")}
      onPointerMove={pick}
      onPointerLeave={() => setAt(null)}
      onFocus={() => setAt((c) => c ?? lastIdx)}
      onBlur={() => setAt(null)}
      onKeyDown={key}
    >
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible text-cat-0-solid" aria-hidden>
          {ys.map((t) => (
            <g key={t}>
              <line x1={left} x2={width - right} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} className={t === 0 ? "stroke-border" : "stroke-rule"} strokeWidth={1} />
              <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[0.75rem] tabular-nums">{s.tick(t)}</text>
            </g>
          ))}
          {months.map((m, i) =>
            labelled.has(i) ? (
              <text key={m} x={x(i)} y={base + 16} textAnchor="middle" className="fill-muted-foreground text-[0.75rem]">
                {monthName(m, false)}
                {years.has(i) && <tspan x={x(i)} dy="1.2em" className="fill-faint">{m.slice(0, 4)}</tspan>}
              </text>
            ) : null,
          )}
          <path d={area} fill="currentColor" fillOpacity={0.1} />
          <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {shown !== null && <line x1={x(shown) + 0.5} x2={x(shown) + 0.5} y1={padTop} y2={base} className="stroke-muted-foreground" strokeWidth={1} />}
          {[...new Set([lastIdx, shown])].map((i) =>
            i === null || vals[i] === null ? null : (
              <circle key={i} cx={x(i)} cy={y(vals[i] as number)} r={4} fill="currentColor" className="stroke-card" strokeWidth={2} />
            ),
          )}
        </svg>
      )}
      {shown !== null && (
        <div
          className="pointer-events-none absolute z-10 min-w-40 rounded-md bg-popover px-3 py-2 text-[0.8125rem] text-popover-foreground border border-border shadow-popover"
          style={{ top: 0, left: flip ? undefined : tipLeft + 12, right: flip ? width - tipLeft + 12 : undefined }}
        >
          <div className="mb-1 text-[0.75rem] text-muted-foreground">{monthName(months[shown])}</div>
          {[s, ...series.filter((o) => o.key !== s.key)].map((o) => (
            <div key={o.key} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span className={cn("h-0.5 w-2.5 rounded-full", o.key === s.key ? "bg-cat-0-solid" : "bg-transparent")} aria-hidden />
                {o.label}
              </span>
              <span className={cn("tabular-nums", o.key === s.key ? "font-semibold text-foreground" : "text-foreground")}>
                {o.values[shown] === null ? "–" : o.format(o.values[shown] as number)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
