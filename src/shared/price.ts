// What a request will cost, in US dollars, from DataForSEO's published price
// list (dataforseo.com/pricing, read 2026-12-19). An estimate to decide
// whether to ask first: what was actually charged is recorded per call.

export const PRICE = {
  /** DataForSEO Labs: per request, plus per row returned. */
  labs: (rows: number) => 0.012 + rows * 0.00012,
  /** Labs' month-by-month history: per request, plus per month. */
  labsHistory: (months: number) => 0.12 + months * 0.0012,
  /** Labs' saved Google result pages: per page returned, nothing per request. */
  labsSerps: (pages: number) => pages * 0.00012,
  /** Backlinks: per request, plus per row returned. */
  backlinks: (rows: number) => 0.024 + rows * 0.000036,
  /** Google results, standard queue: per 10 results checked. */
  serpQueued: (depth: number) => 0.0006 * Math.ceil(depth / 10),
  /** Google results, answered immediately: per 10 results. */
  serpLive: (depth: number) => 0.002 * Math.ceil(depth / 10),
  /** A site crawl, per page; JavaScript rendering costs ten times as much. */
  crawl: (pages: number, javascript: boolean) => pages * (javascript ? 0.0015 : 0.00015),
};

/** Looking up keywords' volume, difficulty, CPC and intent: DataForSEO takes 700 a request. */
export function lookupCost(keywords: number): number {
  if (!keywords) return 0;
  return Math.ceil(keywords / 700) * PRICE.labs(0) + keywords * (PRICE.labs(1) - PRICE.labs(0));
}

/** Tracking keywords: their volumes looked up once, then each checked at `depth` results. */
export function trackCost(keywords: number, depth: number): number {
  if (!keywords) return 0;
  return lookupCost(keywords) + keywords * PRICE.serpQueued(depth);
}
