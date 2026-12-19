import { cn } from "@/lib/utils";

/** A 1.5px trend line: no dots, no axes. Fewer than two points draw nothing. */
export function Sparkline({ values, className, invert }: { values: (number | null)[]; className?: string; invert?: boolean }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return <div className={cn("h-6", className)} aria-hidden />;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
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
