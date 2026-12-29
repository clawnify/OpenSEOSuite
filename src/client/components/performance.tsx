import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, RefreshCw } from "lucide-react";
import { api, ApiError, qs } from "@/api";
import { useApp } from "@/context";
import { useChartView } from "@/hooks/use-chart-view";
import { useLoad } from "@/hooks/use-load";
import { ago, compact, full, money, percent, usd } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  countIn, DEFAULT_VIEW, draw, endOnReading, monthStart, periodToShow, PERIODS, readingStep, windowOf, addMonths,
  type CompareId, type Drawn, type MeasureId, type PeriodId, type Point, type Source, type Step,
} from "../../shared/trend";
import { dateLabel, rangeLabel, TimeChart, type ChartLine } from "./charts";
import { Panel } from "./shared";
import { Button } from "./ui/button";
import { Segmented, Select } from "./ui/select";
import type { Cadence } from "@/types";

type Reading = { at: string; traffic: number | null; keywords: number | null; value: number | null; rank: number | null; referring_domains: number | null; backlinks: number | null };
type Saved<R> = { fetched_at: string; cost: number; rows: R[] } | null;

export interface TrendData {
  domain: string;
  monthly: Saved<{ month: string; traffic: number | null; keywords: number | null; value: number | null }>;
  monthly_estimate: number;
  /** [date, linking sites, backlinks, rank], one a day. */
  links: Saved<[string, number | null, number | null, number | null]>;
  links_estimate: number;
  readings: Reading[];
  project: string | null;
  cadence: Cadence;
}


// A measure ticked on its own is orange. Ticked together, each keeps its own
// colour: orange, blue, magenta and green. Green sits 7 ΔE from orange for
// deuteranopes (checked 2026-12-28), which is why lines also carry their names.
const ALONE = { color: "text-cat-4-solid", swatch: "bg-cat-4-solid" };
const MEASURES: { id: MeasureId; label: string; hint: string; color: string; swatch: string; format: (n: number) => string; money?: boolean }[] = [
  { id: "traffic", label: "Traffic", hint: "Estimated monthly visits from Google", color: "text-cat-4-solid", swatch: "bg-cat-4-solid", format: full },
  { id: "value", label: "Value", hint: "What that traffic would cost as Google ads", color: "text-cat-0-solid", swatch: "bg-cat-0-solid", format: money, money: true },
  { id: "keywords", label: "Keywords", hint: "Keywords ranking in Google's top 100", color: "text-cat-2-solid", swatch: "bg-cat-2-solid", format: full },
  { id: "links", label: "Linking sites", hint: "Sites with at least one link to this one", color: "text-cat-7-solid", swatch: "bg-cat-7-solid", format: full },
];

const tick = (v: number) => compact(v).replace(/\.0(?=[KMB])/, "");
const dayOf = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

function sourcesOf(id: MeasureId, d: TrendData): Source[] {
  const out: Source[] = [];
  if (id === "links") {
    if (d.links) out.push({ step: "day", points: d.links.rows.filter((r) => r[1] !== null).map((r) => ({ t: dayOf(r[0]), v: r[1] as number })) });
  }
  const key = id === "links" ? "referring_domains" : id;
  const own = d.readings.filter((r) => r[key] !== null).map((r) => ({ t: Date.parse(r.at), v: r[key] as number }));
  if (id !== "links" && d.monthly) {
    const months = d.monthly.rows.filter((r) => r[id] !== null).map((r) => ({ t: monthStart(r.month), v: r[id] as number }));
    out.push({ step: "month", points: endOnReading(months, own) });
  }
  if (own.length) out.push({ step: "reading", points: own });
  return out;
}

/** "by month", "by day", "weekly readings". */
function stepName(step: Step, points: Point[]): string {
  if (step === "month") return "by month";
  if (step === "day") return "by day";
  const r = readingStep(points);
  return r === "day" ? "daily readings" : r === "week" ? "weekly readings" : "readings";
}

/**
 * The site's organic performance over a period, with the period before or
 * the year before dashed under it. Traffic, value and keywords come from the
 * month-by-month estimate or the site's own readings; linking sites from
 * DataForSEO's day-by-day counts or the readings. Each source is fetched on a
 * click, at its price; what is saved costs nothing to open.
 */
export function Performance({ target, market }: { target: string; market: { loc?: number; lang?: string } }) {
  const { confirmSpend, setError, refresh } = useApp();
  const { data, reload } = useLoad<TrendData>(`/api/trend${qs({ subject: target, location_code: market.loc, language_code: market.lang })}`);
  // The measures, period, compare and chart-or-table are this person's saved choices.
  const { view, change } = useChartView();
  const { measures: on, table } = view ?? DEFAULT_VIEW;
  const [busy, setBusy] = useState<"history" | "links-history" | null>(null);

  const sources = useMemo(() => (data ? Object.fromEntries(MEASURES.map((m) => [m.id, sourcesOf(m.id, data)])) as Record<MeasureId, Source[]> : null), [data]);
  const now = Date.now();
  const ticked = MEASURES.filter((m) => on.includes(m.id));
  const earliest = sources ? Math.min(...ticked.flatMap((m) => sources[m.id].map((s) => s.points[0]?.t ?? Infinity))) : Infinity;
  const paint = (m: (typeof MEASURES)[number]) => (on.length === 1 ? ALONE : m);

  // A period is offered when some ticked measure has four points in it, or nothing is loaded yet.
  const anyData = !!sources && ticked.some((m) => sources[m.id].length > 0);
  const periodOptions = PERIODS.map((p) => {
    const pw = windowOf(p.id, now, Number.isFinite(earliest) ? earliest : null);
    const ok = !anyData || ticked.some((m) => sources && countIn(sources[m.id], pw) >= 4);
    return { value: p.id, label: p.short, disabled: !ok, hint: ok ? undefined : `Fewer than 4 points in ${p.label}: traffic, value and keywords are estimated once a month` };
  });
  // The saved period, or the nearest one this site has enough points for; the saved one stays saved.
  const period = periodToShow((view ?? DEFAULT_VIEW).period, (id) => !periodOptions.find((o) => o.value === id)!.disabled);
  const savedCompare = (view ?? DEFAULT_VIEW).compare;
  const compare: CompareId = period === "all" && savedCompare === "period" ? "none" : savedCompare;
  const w = windowOf(period, now, Number.isFinite(earliest) ? earliest : null);

  // One measure always stays on; the saved order follows MEASURES so colours and axes never swap.
  const flip = (id: MeasureId) => change({ measures: on.includes(id) ? (on.length > 1 ? on.filter((x) => x !== id) : on) : [...on, id] });

  const fetchSeries = async (kind: "history" | "links-history", estimate: number) => {
    const what = kind === "history" ? "Fetch this site's traffic, value and keywords for every month since October 2020" : "Fetch how many sites linked to this one on each day since 30 January 2019";
    if (!(await confirmSpend(what, estimate))) return;
    setBusy(kind);
    try {
      await api("POST", `/api/reports/${kind}`, { subject: target, location_code: market.loc, language_code: market.lang, confirm: true });
      await reload();
      void refresh();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const results = sources
    ? ticked.map((m) => ({ m, drawn: draw(sources[m.id], w, compare), has: sources[m.id].length > 0 }))
    : [];
  const lines: ChartLine[] = results
    .filter((r): r is typeof r & { drawn: Drawn } => r.drawn !== null)
    .map(({ m, drawn }) => ({
      key: m.id, label: m.label, step: drawn.step, points: drawn.points, compare: drawn.compare,
      format: m.format, tick: m.money ? (v) => `$${tick(v)}` : tick, color: paint(m).color, swatch: paint(m).swatch,
    }));

  const periodLabel = PERIODS.find((p) => p.id === period)!.label;

  const back = (t: number, step: Step) => {
    if (compare === "year") return addMonths(t, -12);
    if (!w.shift) return t;
    return "months" in w.shift ? addMonths(t, -w.shift.months) : t - w.shift.days * 86_400_000;
  };
  const compareName = (t: number, step: Step) => dateLabel(back(t, step), step);

  // What the chart covers, in words.
  const caption = (() => {
    if (!lines.length) return null;
    const a = Math.min(...lines.map((l) => l.points[0].t));
    const b = Math.max(...lines.map((l) => l.points[l.points.length - 1].t));
    const fine = lines.some((l) => l.step !== "month");
    const steps = [...new Set(lines.map((l) => stepName(l.step, l.points)))];
    const how = (steps.length === 1 ? steps[0] : lines.map((l) => `${l.label.toLowerCase()} ${stepName(l.step, l.points)}`).join(", "))
      + (lines.some((l) => l.step === "month" && new Date(l.points[l.points.length - 1].t).getUTCDate() !== 1) ? ", ending on the latest reading" : "");
    const dashed = lines.some((l) => l.compare)
      ? compare === "year" ? " · dashed: a year earlier" : ` · dashed: the ${periodLabel === "1 year" ? "year" : periodLabel} before`
      : "";
    return `${rangeLabel(a, b, fine ? "day" : "month")}, ${how}${dashed}`;
  })();

  const notes: string[] = [];
  for (const r of results) {
    if (!r.has) continue;
    if (!r.drawn) {
      const monthlyOnly = sources![r.m.id].every((s) => s.step === "month");
      notes.push(monthlyOnly
        ? `${r.m.label} is estimated once a month, so ${periodLabel} hold too few points for a line. Pick 6 months or longer${data?.project ? "" : ", or add the site on the dashboard for weekly readings"}.`
        : `${r.m.label} has fewer than 4 points in ${periodLabel}.`);
    } else if (compare !== "none" && !r.drawn.compare) {
      notes.push(`No ${r.m.label.toLowerCase()} from ${compare === "year" ? "a year earlier" : `the ${periodLabel} before`} to compare with.`);
    }
  }
  // A history saved before every month was fetched starts later than October 2020.
  const firstMonth = data?.monthly?.rows[0]?.month;
  const olderMissing = !!firstMonth && firstMonth > "2020-10" && ticked.some((m) => m.id !== "links") &&
    (w.start < monthStart(firstMonth) || (compare !== "none" && results.some((r) => r.m.id !== "links" && r.drawn?.step === "month" && !r.drawn.compare)));

  const needsMonthly = !!data && !data.monthly && ticked.some((m) => m.id !== "links");
  const needsLinks = !!data && !data.links && on.includes("links");

  const toggles = (
    <div role="group" aria-label="Measures shown" className={cn("flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1", !view && "invisible")}>
      {MEASURES.map((m) => {
        const isOn = on.includes(m.id);
        return (
          <button
            key={m.id}
            type="button"
            role="checkbox"
            aria-checked={isOn}
            onClick={() => flip(m.id)}
            className="group inline-flex h-7 items-center gap-1.5 rounded-sm text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={cn(
                "inline-flex size-4 items-center justify-center rounded-[0.25rem] text-white transition-colors",
                isOn ? paint(m).swatch : "border border-border bg-card group-hover:border-muted-foreground",
              )}
              aria-hidden
            >
              {isOn && <Check className="size-3" strokeWidth={3} />}
            </span>
            <span className={isOn ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}>{m.label}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <Panel title="Organic performance" hint={on.length === 1 ? ticked[0].hint : "Each measure on its own scale from zero"} action={toggles}>
      <div className={cn("flex flex-wrap items-center justify-between gap-2", !view && "invisible")}>
        <Segmented label="Period" value={period} onChange={(v) => change({ period: v as PeriodId })} options={periodOptions} />
        <Select
          label="Compare with"
          prefix="Compare:"
          value={compare}
          onChange={(v) => change({ compare: v as CompareId })}
          options={[
            { value: "none", label: "Off" },
            ...(period === "all" ? [] : [{ value: "period", label: "Previous period", hint: `The ${periodLabel} before` }]),
            { value: "year", label: "Previous year", hint: "The same dates a year earlier" },
          ]}
        />
      </div>

      {!data || !view ? (
        <div className="h-[240px] animate-pulse rounded-sm bg-secondary" aria-busy="true" />
      ) : (
        <>
          {lines.length > 0 && (
            <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
              {lines.map((l) => {
                const d = results.find((r) => r.m.id === l.key)!.drawn!;
                const diff = d.against ? d.last.v - d.against.v : null;
                const p = d.against ? percent(d.last.v, d.against.v) : null;
                return (
                  <div key={l.key} className="flex flex-col gap-1">
                    <span className="inline-flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                      {lines.length > 1 && <span className={cn("h-0.5 w-3 rounded-full", l.swatch)} aria-hidden />}
                      {l.label}, {dateLabel(d.last.t, d.step)}
                    </span>
                    <span className="text-[1.75rem] font-semibold leading-none tracking-[-0.02em] tabular-nums">{l.format(d.last.v)}</span>
                    {diff !== null && d.against && (
                      <span className={cn(
                        "inline-flex w-fit items-center gap-1 rounded-full px-2 text-[0.8125rem] font-medium leading-5 tabular-nums",
                        diff > 0 ? "bg-success-tint text-success" : diff < 0 ? "bg-destructive-tint text-destructive" : "bg-secondary text-muted-foreground",
                      )}>
                        {diff > 0 ? <ArrowUp className="size-3" aria-hidden /> : diff < 0 ? <ArrowDown className="size-3" aria-hidden /> : null}
                        {diff === 0 ? "No change" : `${l.format(Math.abs(diff))}${p !== null ? ` · ${p > 0 ? "+" : ""}${p}%` : ""}`}
                        <span className="font-normal">{d.against.compared ? "on" : "since"} {dateLabel(d.against.t, d.step)}</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {lines.length > 0 && (table ? <TrendTable lines={lines} /> : <TimeChart lines={lines} compareName={compareName} />)}
          {caption && <p className="text-[0.8125rem] text-muted-foreground">{caption}</p>}

          {(needsMonthly || needsLinks || olderMissing || notes.length > 0) && (
            <div className="flex flex-col items-start gap-2 text-[0.8125rem] text-muted-foreground">
              {notes.map((n) => <p key={n}>{n}</p>)}
              {needsMonthly && (
                <>
                  <p>{lines.length ? "The month-by-month estimate goes back to October 2020." : "Traffic, value and keywords month by month, since October 2020, are a separate request."}</p>
                  <Button variant="secondary" disabled={busy !== null} onClick={() => void fetchSeries("history", data.monthly_estimate)}>
                    {busy === "history" ? "Asking DataForSEO…" : `Load monthly history · ${usd(data.monthly_estimate)}`}
                  </Button>
                </>
              )}
              {olderMissing && !needsMonthly && (
                <>
                  <p>The saved history starts in {dateLabel(monthStart(firstMonth!), "month")}. DataForSEO has every month since October 2020.</p>
                  <Button variant="secondary" disabled={busy !== null} onClick={() => void fetchSeries("history", data.monthly_estimate)}>
                    {busy === "history" ? "Asking DataForSEO…" : `Load every month · ${usd(data.monthly_estimate)}`}
                  </Button>
                </>
              )}
              {needsLinks && (
                <>
                  <p>How many sites linked to this one on each day since 30 January 2019 is a separate request.</p>
                  <Button variant="secondary" disabled={busy !== null} onClick={() => void fetchSeries("links-history", data.links_estimate)}>
                    {busy === "links-history" ? "Asking DataForSEO…" : `Load linking sites by day · ${usd(data.links_estimate)}`}
                  </Button>
                </>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            {lines.length > 0 ? (
              <button type="button" onClick={() => change({ table: !table })} className="text-[0.8125rem] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                {table ? "Show as chart" : "Show as table"}
              </button>
            ) : <span />}
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[0.75rem] text-muted-foreground">
              {data.monthly && ticked.some((m) => m.id !== "links") && (
                <SavedSeries what="Monthly history" saved={data.monthly} estimate={data.monthly_estimate} busy={busy === "history"} onRefresh={() => void fetchSeries("history", data.monthly_estimate)} />
              )}
              {data.links && on.includes("links") && (
                <SavedSeries what="Linking sites" saved={data.links} estimate={data.links_estimate} busy={busy === "links-history"} onRefresh={() => void fetchSeries("links-history", data.links_estimate)} />
              )}
              {data.readings.length > 0 && (
                <span>{data.readings.length === 1 ? "1 reading" : `${data.readings.length.toLocaleString()} readings`} of this site{data.project && data.cadence !== "off" ? `, taken ${data.cadence}` : ""}</span>
              )}
            </div>
          </div>
        </>
      )}
    </Panel>
  );
}

function SavedSeries({ what, saved, estimate, busy, onRefresh }: { what: string; saved: { fetched_at: string; cost: number }; estimate: number; busy: boolean; onRefresh: () => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      {what} saved {ago(saved.fetched_at)} · cost {usd(saved.cost)}
      <Button variant="ghost" onClick={onRefresh} disabled={busy} className="h-6 text-[0.75rem]">
        <RefreshCw aria-hidden />
        Refresh · {usd(estimate)}
      </Button>
    </span>
  );
}

/** The chart's points as rows, newest first: one row per date any line has. */
function TrendTable({ lines }: { lines: ChartLine[] }) {
  const fine = lines.some((l) => l.step !== "month");
  const key = (t: number) => (fine ? new Date(t).toISOString().slice(0, 10) : new Date(t).toISOString().slice(0, 7));
  const byDate = new Map<string, { t: number; values: Map<string, number> }>();
  for (const l of lines) {
    for (const p of l.points) {
      const k = key(p.t);
      const row = byDate.get(k) ?? { t: p.t, values: new Map() };
      row.values.set(l.key, p.v);
      byDate.set(k, row);
    }
  }
  const rows = [...byDate.values()].sort((a, b) => b.t - a.t);
  return (
    <div className="max-h-[240px] overflow-auto">
      <table className="w-full text-[0.8125rem]">
        <thead className="sticky top-0 bg-card text-left text-muted-foreground">
          <tr>
            <th className="py-1 font-medium">{fine ? "Date" : "Month"}</th>
            {lines.map((l) => <th key={l.key} className="py-1 text-right font-medium">{l.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.t} className="border-t border-rule">
              <td className="py-1">{dateLabel(r.t, fine ? "day" : "month")}</td>
              {lines.map((l) => <td key={l.key} className="py-1 text-right tabular-nums">{r.values.has(l.key) ? l.format(r.values.get(l.key)!) : "–"}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
