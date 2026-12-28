/** Compact count: 1,234 → 1.2K, 3,350,000 → 3.4M. Missing values are a dash, never a zero. */
export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${Math.round(n / 1e3)}K`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export const full = (n: number | null | undefined) => (n === null || n === undefined ? "–" : Math.round(n).toLocaleString());

/** A DataForSEO charge: cents and below keep their digits, so $0.0144 is not shown as $0.01. */
export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined) return "–";
  if (n === 0) return "$0";
  if (n < 0.1) return `$${n.toFixed(4).replace(/0+$/, "")}`;
  return `$${n.toFixed(2)}`;
}

/** Money people read as a price (CPC, traffic value). */
export const money = (n: number | null | undefined) => (n === null || n === undefined ? "–" : n >= 1000 ? `$${compact(n)}` : `$${n.toFixed(n < 10 ? 2 : 0)}`);

export function delta(now: number | null | undefined, before: number | null | undefined): number | null {
  if (now === null || now === undefined || before === null || before === undefined) return null;
  return now - before;
}

/** The change as a whole percentage, or null when the starting value is under 10 and a percentage would mislead (1 to 93 is not "+9200%"). */
export function percent(now: number, before: number): number | null {
  return Math.abs(before) < 10 ? null : Math.round(((now - before) / Math.abs(before)) * 100);
}

export const signed = (n: number) => (n > 0 ? `+${compact(n)}` : n < 0 ? `−${compact(-n)}` : "0");

export function when(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T").replace(" +00:00", "Z"));
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return when(iso);
}

export function until(iso: string | null | undefined): string {
  if (!iso) return "–";
  const s = (Date.parse(iso) - Date.now()) / 1000;
  if (s <= 60) return "in a minute";
  if (s < 3600) return `in ${Math.round(s / 60)} min`;
  if (s < 86400) return `in ${Math.round(s / 3600)} h`;
  return `in ${Math.round(s / 86400)} d`;
}

/** Keyword difficulty in words, on DataForSEO's 0–100 scale. */
export function kdLabel(kd: number | null | undefined): string {
  if (kd === null || kd === undefined) return "Unknown";
  if (kd < 15) return "Easy";
  if (kd < 30) return "Medium";
  if (kd < 50) return "Hard";
  if (kd < 70) return "Very hard";
  return "Super hard";
}

export const pathOf = (url: string | null | undefined) => {
  if (!url) return "–";
  try {
    const u = new URL(url);
    return u.pathname + u.search || "/";
  } catch {
    return url;
  }
};

export const hostOf = (url: string | null | undefined) => {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

export const plural = (n: number, one: string, many = `${one}s`) => `${full(n)} ${n === 1 ? one : many}`;
