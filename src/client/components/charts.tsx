import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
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
  /** The line's colour as a text class (the SVG draws in currentColor) and its key as a background class. */
  color: string;
  swatch: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-01" as its short month and year. */
export function monthName(ym: string, withYear = true): string {
  const [y, m] = ym.split("-");
  const name = MONTHS[Number(m) - 1] ?? ym;
  return withYear ? `${name} ${y}` : name;
}

/** Four equal steps from 0 up past `max`, each 1, 2, 2.5 or 5 times a power of ten, so every series' ticks land on the same gridlines. */
function scale4(max: number): number[] {
  if (!(max > 0)) return [0, 0.25, 0.5, 0.75, 1];
  const rough = max / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((st) => st * 4 >= max) ?? 10 * mag;
  return [0, 1, 2, 3, 4].map((k) => k * step);
}

/**
 * Measures over months on one chart, each line in its own colour and on its
 * own scale from zero: the first measure's scale on the left, the second's on
 * the right, both on the same gridlines. A third has no scale drawn; its
 * values are in the readout. One measure alone gets a 10% wash under it.
 * Pointer or arrow keys move a crosshair whose readout lists every series at
 * that month.
 */
export function TrendChart({ months, series, active, height = 220 }: { months: string[]; series: TrendSeries[]; active: string[]; height?: number }) {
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

  const shown = series.filter((x) => active.includes(x.key));
  const scales = new Map(shown.map((x) => [x.key, scale4(Math.max(0, ...x.values.filter((v): v is number => v !== null)))]));
  const [first, second] = shown;
  const gutter = (x: TrendSeries | undefined) => (x ? Math.max(28, ...(scales.get(x.key) ?? []).map((t) => x.tick(t).length * 7 + 10)) : 18);
  const left = gutter(first);
  const right = second ? gutter(second) : 18;
  const padTop = 24;
  const bottom = 36;
  const plotW = Math.max(1, width - left - right);
  const plotH = height - padTop - bottom;
  const n = months.length;
  const x = (i: number) => left + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const base = padTop + plotH;
  const yOf = (key: string) => {
    const top = scales.get(key)?.[4] || 1;
    return (v: number) => padTop + (1 - v / top) * plotH;
  };

  const lastIdx = (vals: (number | null)[]) => vals.reduce<number | null>((acc, v, i) => (v === null ? acc : i), null);
  const paths = shown.map((sr) => {
    const y = yOf(sr.key);
    const runs: number[][] = [];
    sr.values.forEach((v, i) => {
      if (v === null) return;
      const last = runs[runs.length - 1];
      if (last && last[last.length - 1] === i - 1) last.push(i);
      else runs.push([i]);
    });
    const pt = (i: number) => `${x(i).toFixed(1)},${y(sr.values[i] as number).toFixed(1)}`;
    const line = runs.map((r) => r.map((i, k) => `${k ? "L" : "M"}${pt(i)}`).join("")).join("");
    const area = runs.filter((r) => r.length > 1).map((r) => `M${x(r[0]).toFixed(1)},${base}` + r.map((i) => `L${pt(i)}`).join("") + `L${x(r[r.length - 1]).toFixed(1)},${base}Z`).join("");
    return { sr, y, line, area, end: lastIdx(sr.values) };
  });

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
  const newest = Math.max(-1, ...shown.map((sr) => lastIdx(sr.values) ?? -1));
  // The readout sits right of the crosshair, else left of it, else as far in as the chart allows.
  const tip = useRef<HTMLDivElement>(null);
  const [tipW, setTipW] = useState(180);
  useLayoutEffect(() => { if (tip.current) setTipW(tip.current.offsetWidth); }, [at, active.length]);
  const cx = at === null ? 0 : x(at);
  const tipX = cx + 12 + tipW <= width ? cx + 12 : cx - 12 - tipW >= 0 ? cx - 12 - tipW : Math.max(0, Math.min(width - tipW, cx - tipW / 2));
  const axisKey = (sr: TrendSeries, side: "left" | "right") => (
    <div className={cn("pointer-events-none absolute top-0 inline-flex items-center gap-1.5 text-[0.75rem] text-muted-foreground", side === "left" ? "left-0" : "right-0")}>
      <span className={cn("h-0.5 w-2.5 rounded-full", sr.swatch)} aria-hidden />
      {sr.label}
    </div>
  );

  return (
    <div
      ref={box}
      className="relative select-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ height }}
      tabIndex={0}
      role="img"
      aria-label={shown.map((sr) => `${sr.label} by month: ` + months.map((m, i) => `${monthName(m)} ${sr.values[i] === null ? "no data" : sr.format(sr.values[i] as number)}`).join(", ")).join(". ")}
      onPointerMove={pick}
      onPointerLeave={() => setAt(null)}
      onFocus={() => setAt((c) => c ?? (newest >= 0 ? newest : null))}
      onBlur={() => setAt(null)}
      onKeyDown={key}
    >
      {first && axisKey(first, "left")}
      {second && axisKey(second, "right")}
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden>
          {[0, 1, 2, 3, 4].map((k) => {
            const gy = Math.round(padTop + (1 - k / 4) * plotH) + 0.5;
            return (
              <g key={k}>
                <line x1={left} x2={width - right} y1={gy} y2={gy} className={k === 0 ? "stroke-border" : "stroke-rule"} strokeWidth={1} />
                {first && <text x={left - 8} y={gy} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[0.75rem] tabular-nums">{first.tick(scales.get(first.key)![k])}</text>}
                {second && <text x={width - right + 8} y={gy} dy="0.32em" textAnchor="start" className="fill-muted-foreground text-[0.75rem] tabular-nums">{second.tick(scales.get(second.key)![k])}</text>}
              </g>
            );
          })}
          {months.map((m, i) =>
            labelled.has(i) ? (
              <text key={m} x={x(i)} y={base + 16} textAnchor="middle" className="fill-muted-foreground text-[0.75rem]">
                {monthName(m, false)}
                {years.has(i) && <tspan x={x(i)} dy="1.2em" className="fill-faint">{m.slice(0, 4)}</tspan>}
              </text>
            ) : null,
          )}
          {paths.length === 1 && <path d={paths[0].area} fill="currentColor" fillOpacity={0.1} className={paths[0].sr.color} />}
          {paths.map((p) => <path key={p.sr.key} d={p.line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className={p.sr.color} />)}
          {at !== null && <line x1={x(at) + 0.5} x2={x(at) + 0.5} y1={padTop} y2={base} className="stroke-muted-foreground" strokeWidth={1} />}
          {paths.flatMap((p) =>
            [...new Set([p.end, at])].map((i) =>
              i === null || p.sr.values[i] === null ? null : (
                <circle key={`${p.sr.key}-${i}`} cx={x(i)} cy={p.y(p.sr.values[i] as number)} r={4} fill="currentColor" strokeWidth={2} className={cn("stroke-card", p.sr.color)} />
              ),
            ),
          )}
        </svg>
      )}
      {at !== null && (
        <div
          ref={tip}
          className="pointer-events-none absolute z-10 min-w-44 rounded-md bg-popover px-3 py-2 text-[0.8125rem] text-popover-foreground shadow-float"
          style={{ top: padTop, left: tipX }}
        >
          <div className="mb-1 text-[0.75rem] text-muted-foreground">{monthName(months[at])}</div>
          {[...shown, ...series.filter((o) => !active.includes(o.key))].map((o) => {
            const on = active.includes(o.key);
            return (
              <div key={o.key} className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span className={cn("h-0.5 w-2.5 rounded-full", on ? o.swatch : "bg-transparent")} aria-hidden />
                  {o.label}
                </span>
                <span className={cn("tabular-nums text-foreground", on && "font-semibold")}>{o.values[at] === null ? "–" : o.format(o.values[at] as number)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
