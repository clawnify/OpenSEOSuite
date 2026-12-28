import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { nearest, tolerance, type Point, type Step } from "../../shared/trend";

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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = 86_400_000;

/** A moment as its step reads it: "Dec 2026" for a month's estimate, "28 Dec 2026" otherwise. */
export function dateLabel(t: number, step: Step, withYear = true): string {
  const d = new Date(t);
  const m = MONTHS[d.getUTCMonth()];
  // A monthly line's last point can be a reading on another day (endOnReading): that one is named by its day.
  if (step === "month" && d.getUTCDate() === 1) return withYear ? `${m} ${d.getUTCFullYear()}` : m;
  return withYear ? `${d.getUTCDate()} ${m} ${d.getUTCFullYear()}` : `${d.getUTCDate()} ${m}`;
}

/** "Jan to Dec 2026", "29 Sep to 28 Dec 2026", "Oct 2020 to Dec 2026". */
export function rangeLabel(a: number, b: number, step: Step): string {
  const sameYear = new Date(a).getUTCFullYear() === new Date(b).getUTCFullYear();
  return `${dateLabel(a, step, !sameYear)} to ${dateLabel(b, step)}`;
}

/** Four equal steps from 0 up past `max`, each a round multiple of a power of ten, so every line's ticks land on the same gridlines. */
function scale4(max: number): number[] {
  if (!(max > 0)) return [0, 0.25, 0.5, 0.75, 1];
  const rough = max / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10].map((f) => f * mag).find((st) => st * 4 >= max) ?? 10 * mag;
  return [0, 1, 2, 3, 4].map((k) => k * step);
}

/** Dates along the bottom: days for a short span, months for a longer one, years for the longest; never closer than about 56px. */
function timeTicks(t0: number, t1: number, plotW: number): { t: number; label: string; year?: string }[] {
  const span = Math.max(DAY, t1 - t0);
  if (span <= 120 * DAY) {
    const perDay = plotW / (span / DAY);
    const k = [1, 2, 7, 14, 30].find((n) => n * perDay >= 56) ?? 30;
    // Counted back from the newest day, so the last tick is always today's side of the chart.
    const out = [];
    for (let t = Math.floor(t1 / DAY) * DAY; t >= t0; t -= k * DAY) out.unshift({ t, label: dateLabel(t, "day", false) });
    return out;
  }
  const perMonth = plotW / (span / (30.44 * DAY));
  const m = [1, 2, 3, 6, 12, 24].find((n) => n * perMonth >= 44) ?? 24;
  const out: { t: number; label: string; year?: string }[] = [];
  const d0 = new Date(t0);
  let seenYear = -1;
  for (let i = 0; ; i++) {
    const t = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + i, 1);
    if (t > t1) break;
    if (t < t0) continue;
    const d = new Date(t);
    const idx = d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (idx % m !== 0) continue;
    if (m >= 12) out.push({ t, label: String(d.getUTCFullYear()) });
    else {
      const y = d.getUTCFullYear();
      out.push({ t, label: MONTHS[d.getUTCMonth()], year: y !== seenYear ? String(y) : undefined });
      seenYear = y;
    }
  }
  return out;
}

export interface ChartLine {
  key: string;
  label: string;
  step: Step;
  /** Oldest first, at least four. */
  points: Point[];
  /** The period before or the year before, moved onto these dates: drawn dashed. */
  compare: Point[] | null;
  /** The value as the readout shows it. */
  format: (n: number) => string;
  /** The value as an axis tick shows it. */
  tick: (n: number) => string;
  /** The line's colour as a text class (the SVG draws in currentColor) and its key as a background class. */
  color: string;
  swatch: string;
}

/**
 * Runs of points close enough to join: a missing day breaks a daily line and a
 * missing month a monthly one, rather than bridging it. Months are counted by
 * the calendar, so a monthly line ending on a reading late in the next month
 * still joins.
 */
function runs(points: Point[], step: Step): Point[][] {
  const month = (t: number) => new Date(t).getUTCFullYear() * 12 + new Date(t).getUTCMonth();
  const joins = (a: number, b: number) => (step === "day" ? b - a <= 3 * DAY : step === "month" ? month(b) - month(a) <= 1 : true);
  const out: Point[][] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && joins(last[last.length - 1].t, p.t)) last.push(p);
    else out.push([p]);
  }
  return out;
}

/**
 * Measures over time on one chart, each in its own colour and on its own scale
 * from zero: the first one's scale on the left, the second's on the right,
 * both on the same gridlines; a third has its values in the readout. A
 * comparison is the same colour, dashed. One line alone gets a 10% wash under
 * it; two or more are named at their ends. Pointer or arrow keys move a
 * crosshair whose readout lists every line at that date.
 */
export function TimeChart({ lines, height = 240, compareName }: { lines: ChartLine[]; height?: number; compareName?: (t: number, step: Step) => string }) {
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

  const all = lines.flatMap((l) => [...l.points, ...(l.compare ?? [])]);
  const t0 = Math.min(...all.map((p) => p.t));
  const t1 = Math.max(...all.map((p) => p.t));
  const scales = new Map(lines.map((l) => [l.key, scale4(Math.max(0, ...l.points.map((p) => p.v), ...(l.compare ?? []).map((p) => p.v)))]));
  const [first, second] = lines;
  const gutter = (l: ChartLine | undefined) => (l ? Math.max(28, ...(scales.get(l.key) ?? []).map((t) => l.tick(t).length * 7 + 10)) : 18);
  const left = gutter(first);
  const right = second ? gutter(second) : 18;
  const padTop = 24;
  const bottom = 36;
  const plotW = Math.max(1, width - left - right);
  const plotH = height - padTop - bottom;
  const x = (t: number) => left + (t1 === t0 ? plotW / 2 : ((t - t0) / (t1 - t0)) * plotW);
  const base = padTop + plotH;
  const yOf = (key: string) => {
    const top = scales.get(key)?.[4] || 1;
    return (v: number) => padTop + (1 - v / top) * plotH;
  };
  const pathOf = (pts: Point[], y: (v: number) => number) => pts.map((p, k) => `${k ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("");

  const drawn = lines.map((l) => {
    const y = yOf(l.key);
    const parts = runs(l.points, l.step);
    return {
      l,
      y,
      line: parts.map((r) => pathOf(r, y)).join(""),
      area: parts.filter((r) => r.length > 1).map((r) => `M${x(r[0].t).toFixed(1)},${base}` + r.map((p) => `L${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("") + `L${x(r[r.length - 1].t).toFixed(1)},${base}Z`).join(""),
      dashed: l.compare ? runs(l.compare, l.step).map((r) => pathOf(r, y)).join("") : null,
      end: l.points[l.points.length - 1],
    };
  });

  // Names at the line ends, nudged apart so two never overlap.
  const names = lines.length > 1
    ? drawn.map((d) => ({ key: d.l.key, label: d.l.label, x: x(d.end.t), y: d.y(d.end.v) - 10 })).sort((a, b) => a.y - b.y)
    : [];
  for (let k = 1; k < names.length; k++) names[k].y = Math.max(names[k].y, names[k - 1].y + 14);

  const ticks = width > 0 ? timeTicks(t0, t1, plotW) : [];
  // The crosshair follows the first line's points; the others are read at the nearest point within their step.
  const anchor = first?.points ?? [];
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = t0 + ((e.clientX - r.left - left) / plotW) * (t1 - t0);
    const p = nearest(anchor, t);
    setAt(p ? anchor.indexOf(p) : null);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const d = e.key === "ArrowLeft" ? -1 : 1;
      setAt((cur) => Math.min(anchor.length - 1, Math.max(0, (cur ?? anchor.length - 1) + (cur === null ? 0 : d))));
    } else if (e.key === "Escape") setAt(null);
  };
  const when = at === null ? null : anchor[at]?.t ?? null;
  const valueAt = (pts: Point[] | null, step: Step) => {
    if (!pts || when === null) return null;
    const p = nearest(pts, when);
    return p && Math.abs(p.t - when) <= tolerance(step) ? p : null;
  };
  const tip = useRef<HTMLDivElement>(null);
  const [tipW, setTipW] = useState(180);
  useLayoutEffect(() => { if (tip.current) setTipW(tip.current.offsetWidth); }, [at, lines.length]);
  const cx = when === null ? 0 : x(when);
  const tipX = cx + 12 + tipW <= width ? cx + 12 : cx - 12 - tipW >= 0 ? cx - 12 - tipW : Math.max(0, Math.min(width - tipW, cx - tipW / 2));
  const axisKey = (l: ChartLine, side: "left" | "right") => (
    <div className={cn("pointer-events-none absolute top-0 inline-flex items-center gap-1.5 text-[0.75rem] text-muted-foreground", side === "left" ? "left-0" : "right-0")}>
      <span className={cn("h-0.5 w-2.5 rounded-full", l.swatch)} aria-hidden />
      {l.label}
    </div>
  );
  const summary = lines.map((l) => {
    const a = l.points[0];
    const b = l.points[l.points.length - 1];
    return `${l.label}: ${l.format(a.v)} on ${dateLabel(a.t, l.step)}, ${l.format(b.v)} on ${dateLabel(b.t, l.step)}, ${l.points.length} points`;
  }).join(". ");

  return (
    <div
      ref={box}
      className="relative select-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ height }}
      tabIndex={0}
      role="img"
      aria-label={summary}
      onPointerMove={pick}
      onPointerLeave={() => setAt(null)}
      onFocus={() => setAt((c) => c ?? (anchor.length ? anchor.length - 1 : null))}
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
          {ticks.map((tk) => (
            <text key={tk.t} x={x(tk.t)} y={base + 16} textAnchor="middle" className="fill-muted-foreground text-[0.75rem]">
              {tk.label}
              {tk.year && <tspan x={x(tk.t)} dy="1.2em" className="fill-faint">{tk.year}</tspan>}
            </text>
          ))}
          {drawn.length === 1 && <path d={drawn[0].area} fill="currentColor" fillOpacity={0.1} className={drawn[0].l.color} />}
          {drawn.map((d) => d.dashed && <path key={`${d.l.key}-was`} d={d.dashed} fill="none" stroke="currentColor" strokeOpacity={0.55} strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" className={d.l.color} />)}
          {drawn.map((d) => <path key={d.l.key} d={d.line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className={d.l.color} />)}
          {when !== null && <line x1={x(when) + 0.5} x2={x(when) + 0.5} y1={padTop} y2={base} className="stroke-muted-foreground" strokeWidth={1} />}
          {drawn.flatMap((d) =>
            [d.end, valueAt(d.l.points, d.l.step)].filter((p, k, a): p is Point => p !== null && a.indexOf(p) === k).map((p) => (
              <circle key={`${d.l.key}-${p.t}`} cx={x(p.t)} cy={d.y(p.v)} r={4} fill="currentColor" strokeWidth={2} className={cn("stroke-card", d.l.color)} />
            )),
          )}
          {names.map((nm) => (
            <text key={`name-${nm.key}`} x={Math.min(nm.x, width - right - 4)} y={nm.y} textAnchor="end" className="fill-muted-foreground text-[0.75rem] font-medium" stroke="var(--color-card)" strokeWidth={3} paintOrder="stroke">
              {nm.label}
            </text>
          ))}
        </svg>
      )}
      {when !== null && (
        <div
          ref={tip}
          className="pointer-events-none absolute z-10 min-w-44 rounded-md bg-popover px-3 py-2 text-[0.8125rem] text-popover-foreground shadow-float"
          style={{ top: padTop, left: tipX }}
        >
          <div className="mb-1 text-[0.75rem] text-muted-foreground">{dateLabel(when, first.step)}</div>
          {lines.map((l) => {
            const p = valueAt(l.points, l.step);
            const was = valueAt(l.compare, l.step);
            return (
              <div key={l.key} className="flex flex-col">
                <div className="flex items-center justify-between gap-4">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span className={cn("h-0.5 w-2.5 rounded-full", l.swatch)} aria-hidden />
                    {l.label}
                  </span>
                  <span className="font-semibold tabular-nums text-foreground">{p ? l.format(p.v) : "–"}</span>
                </div>
                {was && compareName && (
                  <div className="flex items-center justify-between gap-4 text-[0.75rem] text-muted-foreground">
                    <span className="pl-4">{compareName(was.t, l.step)}</span>
                    <span className="tabular-nums">{l.format(was.v)}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
