export type Cadence = "daily" | "weekly" | "off";

export interface Settings {
  location_code: number;
  language_code: string;
  confirm_over: number;
  rank_cadence: Cadence;
  rank_depth: number;
  /** How often each site's numbers are read for the dashboard. */
  snapshot_cadence: Cadence;
  audit_max_pages: number;
  audit_javascript: boolean;
  next_step_at: string | null;
  last_error: string | null;
}

export interface Status {
  dataforseo: { connected: boolean; login: string | null; balance: number | null; problem: string | null };
  spend: { today: number; month: number; all: number };
  settings: Settings;
  next_step_at: string | null;
  last_error: string | null;
}

export interface Market {
  location_code: number;
  name: string;
  /** Two-letter ISO country code, for the flag. */
  iso: string | null;
  languages: { code: string; name: string }[];
}

export type Kind =
  | "overview" | "history" | "links-history" | "organic-keywords" | "top-pages" | "competitors" | "content-gap"
  | "backlinks" | "referring-domains" | "anchors" | "link-intersect"
  | "keyword" | "keyword-ideas" | "batch";

export interface ReportMeta<S = unknown> {
  id: string;
  kind: Kind;
  subject: string;
  location_code: number | null;
  language_code: string | null;
  options: Record<string, unknown>;
  cost: number;
  fetched_at: string;
  summary: S;
  rows_saved: number;
  available: number | null;
}

export interface ReportAnswer<R = Row, S = unknown> {
  report: ReportMeta<S> | null;
  rows: R[];
  total: number;
  page: number;
  limit: number;
  estimate?: number;
  needs_confirm?: boolean;
}

export type Row = Record<string, unknown>;

export interface Organic {
  keywords: number | null;
  traffic: number | null;
  value: number | null;
  top3: number | null;
  top10: number | null;
  bands: Record<"1-3" | "4-10" | "11-20" | "21-50" | "51-100", number | null>;
  new: number | null;
  up: number | null;
  down: number | null;
  lost: number | null;
}

export interface BacklinkSummary {
  rank: number | null;
  backlinks: number | null;
  referring_domains: number | null;
  referring_domains_nofollow: number | null;
  referring_ips: number | null;
  broken_backlinks: number | null;
  broken_pages: number | null;
  spam_score: number | null;
  first_seen: string | null;
}

export interface OverviewSummary {
  organic: Organic | null;
  paid: { keywords: number | null; traffic: number | null } | null;
  backlinks: BacklinkSummary | null;
  backlinks_note: string | null;
}

export interface KeywordRow {
  keyword: string;
  volume: number | null;
  kd: number | null;
  cpc: number | null;
  competition: string | null;
  intent: string | null;
  intents: string[];
  cluster: string;
  trend: number | null;
  /** The last 12 months of searches, oldest first. Absent from reports saved before it was kept. */
  months?: (number | null)[];
  ref_domains: number | null;
  words: number;
}

export interface KeywordSummary {
  metrics: (KeywordRow & { monthly: { month: string; volume: number | null }[]; serp_features: string[] }) | null;
  features: string[];
  checked_at: string | null;
  serp_note: string | null;
  history: { dates: string[]; rows: { domain: string; url: string | null; positions: (number | null)[]; best: number | null }[] };
}

export interface Point {
  at: string;
  traffic: number | null;
  keywords: number | null;
  value: number | null;
  rank: number | null;
  referring_domains: number | null;
  backlinks: number | null;
}

export interface Buckets {
  total: number;
  "1-3": number;
  "4-10": number;
  "11-20": number;
  "21+": number;
  none: number;
  unchecked: number;
}

export interface ProjectCard {
  id: string;
  domain: string;
  name: string;
  created_at: string;
  competitors: { id: string; domain: string }[];
  latest: Point | null;
  previous: Point | null;
  series: Point[];
  /** The last 12 months of traffic from the saved history, or null when it was never fetched. */
  months: { month: string; traffic: number | null }[] | null;
  history_estimate: number;
  cadence: Cadence;
  tracked: Buckets;
  audit: { id: string; score: number | null; previous: number | null; finished_at: string | null; pages: number } | null;
  audit_running: boolean;
}

export interface Tracked {
  id: string;
  project_id: string;
  keyword: string;
  location_code: number;
  language_code: string;
  volume: number | null;
  kd: number | null;
  cpc: number | null;
  intent: string | null;
  task_id: string | null;
  posted_at: string | null;
  position: number | null;
  url: string | null;
  previous_position: number | null;
  best_position: number | null;
  checked_at: string | null;
  error: string | null;
}

export type Severity = "error" | "warning" | "notice";

export interface AuditSummary {
  score: number | null;
  pages: number;
  crawled: number;
  stop_reason: string | null;
  issues: { check: string; label: string; severity: Severity; pages: number }[];
  site: Record<string, boolean>;
  broken_links: number | null;
  broken_resources: number | null;
  duplicate_title: number | null;
  duplicate_description: number | null;
  duplicate_content: number | null;
  non_indexable: number | null;
  links_internal: number | null;
  links_external: number | null;
  server: string | null;
  cms: string | null;
  ssl_valid: boolean | null;
  ssl_expires: string | null;
}

export interface Audit {
  id: string;
  project_id: string;
  status: "crawling" | "done" | "failed";
  max_pages: number;
  javascript: boolean;
  pages_crawled: number;
  score: number | null;
  summary: AuditSummary | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface KeywordList {
  id: string;
  name: string;
  location_code: number;
  language_code: string;
  created_at: string;
  updated_at: string;
}

export interface ListSummary extends KeywordList {
  keywords: number;
  volume: number | null;
}

export interface ListKeyword extends KeywordRow {
  /** When its numbers were read from DataForSEO; null when they never were. */
  checked_at: string | null;
  added_at: string;
}

export interface ListTotals {
  keywords: number;
  volume: number | null;
  kd: number | null;
  unchecked: number;
  oldest: string | null;
  newest: string | null;
}
