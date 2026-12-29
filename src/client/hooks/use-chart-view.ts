import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../context";
import { cleanView, DEFAULT_VIEW, type ChartView } from "../../shared/trend";

type Saved = { chart: ChartView; saves: boolean };

// Loaded once per visit and shared by every site page, so moving between sites
// shows the chart as it was left without asking again.
let saved: Saved | null = null;
let loading: Promise<Saved> | null = null;
// Saves go one after another, so a slow earlier one never lands after a later one.
let saving: Promise<unknown> = Promise.resolve();

/**
 * How this person last left the site chart, and a way to change it. Each
 * change is saved to their own preferences right away; a caller with no person
 * behind it (a preview outside Clawnify) keeps it for the visit only.
 * `view` is null until the saved one has loaded.
 */
export function useChartView() {
  const { setError } = useApp();
  const [view, setView] = useState<ChartView | null>(saved?.chart ?? null);

  useEffect(() => {
    if (saved) return;
    let live = true;
    loading ??= api<Saved>("GET", "/api/preferences")
      .then((r) => ({ chart: cleanView(r.chart), saves: r.saves }))
      .catch((e: unknown) => {
        // The chart still works for this visit; what changes is only that it is not kept.
        setError(`Couldn't load your saved chart choices, so changes won't be kept this visit: ${e instanceof Error ? e.message : String(e)}`);
        return { chart: DEFAULT_VIEW, saves: false };
      });
    void loading.then((r) => {
      saved ??= r;
      if (live) setView(saved.chart);
    });
    return () => {
      live = false;
    };
  }, [setError]);

  const change = useCallback(
    (patch: Partial<ChartView>) => {
      if (!saved) return;
      const chart = cleanView({ ...saved.chart, ...patch });
      saved = { ...saved, chart };
      setView(chart);
      if (!saved.saves) return;
      saving = saving.then(() =>
        api("PUT", "/api/preferences", { chart }).catch((e: unknown) => {
          setError(`Your chart choices weren't saved: ${e instanceof Error ? e.message : String(e)}`);
        }),
      );
    },
    [setError],
  );

  return { view, change };
}
