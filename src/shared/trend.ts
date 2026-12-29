// What the site chart draws for a period: for each measure, the source with
// the most to say (its own readings, the month-by-month estimate or linking
// sites by day), the points inside the period, the same measure shifted from
// the period before or the year before, and what changed. A line needs at
// least four points; fewer are reported, never drawn.

export const MIN_POINTS = 4;
const DAY = 86_400_000;

export interface Point {
  /** Milliseconds, UTC. A month's estimate sits on its first day. */
  t: number;
  v: number;
}

/** day: one point a day; month: one a month; reading: whenever the site was read (weekly or daily, or by hand). */
export type Step = "day" | "month" | "reading";

export interface Source {
  step: Step;
  /** Oldest first. */
  points: Point[];
}

export type PeriodId = "30d" | "60d" | "90d" | "6m" | "1y" | "2y" | "all";
export type CompareId = "none" | "period" | "year";

export const PERIODS: { id: PeriodId; label: string; short: string; days?: number; months?: number }[] = [
  { id: "30d", label: "30 days", short: "30D", days: 30 },
  { id: "60d", label: "60 days", short: "60D", days: 60 },
  { id: "90d", label: "90 days", short: "90D", days: 90 },
  { id: "6m", label: "6 months", short: "6M", months: 6 },
  { id: "1y", label: "1 year", short: "1Y", months: 12 },
  { id: "2y", label: "2 years", short: "2Y", months: 24 },
  { id: "all", label: "All", short: "All" },
];

export type MeasureId = "traffic" | "value" | "keywords" | "links";
export const MEASURE_IDS: MeasureId[] = ["traffic", "value", "keywords", "links"];

/** How a person last left the chart: which measures are ticked, the period, the compare, chart or table. */
export interface ChartView {
  measures: MeasureId[];
  period: PeriodId;
  compare: CompareId;
  table: boolean;
}

export const DEFAULT_VIEW: ChartView = { measures: ["traffic"], period: "1y", compare: "none", table: false };

/**
 * A saved view as the chart can use it: unknown values give way to the default,
 * measures keep the chart's order without repeats, and one always stays ticked.
 */
export function cleanView(raw: unknown): ChartView {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const asked = Array.isArray(r.measures) ? r.measures : [];
  const measures = MEASURE_IDS.filter((id) => asked.includes(id));
  return {
    measures: measures.length ? measures : DEFAULT_VIEW.measures,
    period: PERIODS.some((p) => p.id === r.period) ? (r.period as PeriodId) : DEFAULT_VIEW.period,
    compare: r.compare === "period" || r.compare === "year" ? r.compare : "none",
    table: r.table === true,
  };
}

/**
 * The period to show when the saved one has too few points for this site (30
 * days of monthly estimates): the next longer one that has enough, else the
 * nearest shorter one. The saved choice itself is kept for sites that have it.
 */
export function periodToShow(saved: PeriodId, offered: (id: PeriodId) => boolean): PeriodId {
  if (offered(saved)) return saved;
  const i = PERIODS.findIndex((p) => p.id === saved);
  const longer = PERIODS.slice(i + 1).find((p) => offered(p.id));
  const shorter = PERIODS.slice(0, i).reverse().find((p) => offered(p.id));
  return longer?.id ?? shorter?.id ?? saved;
}

/** `t` moved by whole calendar months, keeping the day (a month's first day stays a first day). */
export function addMonths(t: number, months: number): number {
  const d = new Date(t);
  const day = d.getUTCDate();
  const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes()));
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r.getTime();
}

/** "2026-12" as the first instant of that month. */
export const monthStart = (ym: string) => Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1);

export interface Window {
  start: number;
  end: number;
  /** How far back the period before it starts: whole months for month periods, days otherwise. */
  shift: { months: number } | { days: number } | null;
}

/** The period ending now. A month period starts on the first day of its first month, so it holds exactly that many monthly points. "All" starts at the earliest point given. */
export function windowOf(id: PeriodId, now: number, earliest: number | null): Window {
  const p = PERIODS.find((x) => x.id === id)!;
  if (p.days) return { start: now - p.days * DAY, end: now, shift: { days: p.days } };
  if (p.months) {
    const d = new Date(now);
    return { start: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (p.months - 1), 1), end: now, shift: { months: p.months } };
  }
  return { start: earliest ?? now, end: now, shift: null };
}

const inside = (pts: Point[], a: number, b: number) => pts.filter((p) => p.t >= a && p.t <= b);
const FINE: Record<Step, number> = { day: 3, reading: 2, month: 1 };

/**
 * The source a measure is drawn from in a window: of those with at least four
 * points in it, the one reaching furthest back; when two start within about a
 * month of each other, the finer one.
 */
export function pickSource(sources: Source[], w: Window): Source | null {
  const ok = sources
    .map((s) => ({ s, pts: inside(s.points, w.start, w.end) }))
    .filter((x) => x.pts.length >= MIN_POINTS);
  if (!ok.length) return null;
  ok.sort((a, b) => {
    const gap = a.pts[0].t - b.pts[0].t;
    if (Math.abs(gap) > 35 * DAY) return gap;
    return FINE[b.s.step] - FINE[a.s.step];
  });
  return ok[0].s;
}

const back = (t: number, shift: Window["shift"], compare: CompareId): number => {
  if (compare === "year") return addMonths(t, -12);
  if (!shift) return t;
  return "months" in shift ? addMonths(t, -shift.months) : t - shift.days * DAY;
};
const forward = (t: number, shift: Window["shift"], compare: CompareId): number => {
  if (compare === "year") return addMonths(t, 12);
  if (!shift) return t;
  return "months" in shift ? addMonths(t, shift.months) : t + shift.days * DAY;
};

/** How far apart two points may be and still count as the same moment. */
// A monthly line can end on a reading late in its month (endOnReading), so a month matches up to a month away; nearest still takes the closest.
export const tolerance = (step: Step) => (step === "month" ? 31 * DAY : step === "day" ? DAY : 4 * DAY);

/**
 * A monthly series that ends on the site's newest reading. The reading is the
 * same estimate taken later, so it replaces the month it falls in and the line
 * ends where the headline figure does. Older readings change nothing.
 */
export function endOnReading<P extends Point>(months: P[], readings: P[]): P[] {
  const r = readings[readings.length - 1];
  if (!r || !months.length || r.t < months[months.length - 1].t) return months;
  const d = new Date(r.t);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  return [...months.filter((m) => m.t < start), r];
}

export interface Drawn {
  step: Step;
  points: Point[];
  /** The same measure in the period before or the year before, moved onto this period's dates. Null when off or under four points. */
  compare: Point[] | null;
  /** The newest point and what it changed against: the compared point when comparing, else the period's first point. */
  last: Point;
  against: { t: number; v: number; compared: boolean } | null;
}

/** One measure in one window, or null when no source has four points in it. */
export function draw(sources: Source[], w: Window, compare: CompareId): Drawn | null {
  const src = pickSource(sources, w);
  if (!src) return null;
  const points = inside(src.points, w.start, w.end);
  let shifted: Point[] | null = null;
  if (compare !== "none" && (compare === "year" || w.shift)) {
    const from = back(w.start, w.shift, compare);
    const to = back(w.end, w.shift, compare);
    const prev = inside(src.points, from, to).map((p) => ({ t: forward(p.t, w.shift, compare), v: p.v }));
    shifted = prev.length >= MIN_POINTS ? prev : null;
  }
  const last = points[points.length - 1];
  let against: Drawn["against"] = null;
  if (shifted) {
    const near = nearest(shifted, last.t);
    if (near && Math.abs(near.t - last.t) <= tolerance(src.step)) against = { t: back(near.t, w.shift, compare), v: near.v, compared: true };
  } else if (points[0] !== last) {
    against = { t: points[0].t, v: points[0].v, compared: false };
  }
  return { step: src.step, points, compare: shifted, last, against };
}

/** The point closest in time to `t`, by binary search over points oldest first. */
export function nearest(points: Point[], t: number): Point | null {
  if (!points.length) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  const a = points[Math.max(0, lo - 1)];
  const b = points[lo];
  return Math.abs(a.t - t) <= Math.abs(b.t - t) ? a : b;
}

/** Readings as a step for the label: daily, weekly, or irregular, from the median gap between them. */
export function readingStep(points: Point[]): "day" | "week" | "reading" {
  if (points.length < 2) return "reading";
  const gaps = points.slice(1).map((p, i) => p.t - points[i].t).sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  return mid <= 1.5 * DAY ? "day" : mid <= 8 * DAY ? "week" : "reading";
}

/** Points in a window from any of the sources: whether some source could draw the measure there. */
export const countIn = (sources: Source[], w: Window) => Math.max(0, ...sources.map((s) => inside(s.points, w.start, w.end).length));

/**
 * A fall in linking sites worth a look: the newest reading at least 10 sites
 * and a fifth below the median of the three before it. One reading alone can
 * jump (DataForSEO's summary said 126 for a site its day-by-day count put at
 * 63 that day), so this needs four readings and never fires on a single odd one.
 */
export function linkDrop(values: (number | null)[]): { drop: number; before: number } | null {
  const v = values.filter((x): x is number => x !== null);
  if (v.length < 4) return null;
  const before = [...v.slice(-4, -1)].sort((a, b) => a - b)[1];
  const drop = before - v[v.length - 1];
  return drop >= Math.max(10, before * 0.2) ? { drop, before } : null;
}
