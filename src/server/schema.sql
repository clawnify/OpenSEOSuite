-- OpenSEOSuite: keyword research, site explorer, backlinks, rank tracking and
-- site audits on your own DataForSEO account.
-- One schema, edited in place. Each deployed app tracks its own migrations.

-- One row, created by the app on first read (the schema holds no data).
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- The default market: a DataForSEO location code and language code (2840 / en is the United States).
  location_code INTEGER NOT NULL DEFAULT 2840,
  language_code TEXT NOT NULL DEFAULT 'en',
  -- A request estimated above this many US dollars waits for a person to confirm it.
  confirm_over REAL NOT NULL DEFAULT 0.5,
  -- How often tracked keywords are checked, and how deep: 10 results is the first page.
  rank_cadence TEXT NOT NULL DEFAULT 'daily' CHECK (rank_cadence IN ('daily', 'weekly', 'off')),
  rank_depth INTEGER NOT NULL DEFAULT 10,
  -- Each project's traffic and backlink numbers are refreshed this often.
  snapshot_cadence TEXT NOT NULL DEFAULT 'weekly' CHECK (snapshot_cadence IN ('weekly', 'off')),
  -- Pages a site audit crawls at most, and whether it renders JavaScript (about ten times the price).
  audit_max_pages INTEGER NOT NULL DEFAULT 500,
  audit_javascript INTEGER NOT NULL DEFAULT 0,
  -- The queue job booked for the next background step, so a new booking can cancel it.
  next_step_at TEXT,
  job_id TEXT,
  -- The last background failure nobody was watching, shown on the dashboard until the next step succeeds.
  last_error TEXT,
  -- When a weekly refresh last failed: the next one waits a few hours.
  snapshot_failed_at TEXT,
  -- 1 reads each site's numbers daily instead of weekly (snapshot_cadence stays the on/off switch).
  -- A column of its own because an existing table's CHECK cannot change in place.
  snapshot_daily INTEGER NOT NULL DEFAULT 0
);

-- Each person's own choices, kept by their user id. chart is JSON: the measures
-- ticked on the site chart, its period, its compare and whether it shows a table.
CREATE TABLE IF NOT EXISTS preferences (
  user_id TEXT PRIMARY KEY,
  chart TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A site you work on: yours, or a client's. Competitors belong to it.
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS competitors (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (project_id, domain)
);

-- Every report fetched from DataForSEO, kept: opening it again costs nothing,
-- and successive fetches of the same report are its history.
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  -- Which report (overview, organic-keywords, backlinks, ...), and what it is about.
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  -- A hash of the kind, subject, market and options: one key per distinct request.
  cache_key TEXT NOT NULL,
  location_code INTEGER,
  language_code TEXT,
  params TEXT NOT NULL DEFAULT '{}',
  -- The report as the app shows it, not DataForSEO's raw answer.
  data TEXT NOT NULL,
  -- What DataForSEO charged for it, in US dollars.
  cost REAL NOT NULL DEFAULT 0,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS reports_key ON reports (cache_key, fetched_at);
CREATE INDEX IF NOT EXISTS reports_subject ON reports (kind, subject, fetched_at);

-- What DataForSEO charged for each call, as it reported it.
CREATE TABLE IF NOT EXISTS spend (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  cost REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS spend_created ON spend (created_at);

-- A keyword whose position for a project's domain is checked on a schedule.
CREATE TABLE IF NOT EXISTS tracked_keywords (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  location_code INTEGER NOT NULL,
  language_code TEXT NOT NULL,
  -- Looked up once when the keyword is added.
  volume INTEGER,
  kd INTEGER,
  cpc REAL,
  intent TEXT,
  -- The check in flight: DataForSEO's task id, and when it was posted.
  task_id TEXT,
  posted_at TEXT,
  -- The latest finished check. position NULL means not found within the depth checked.
  position INTEGER,
  url TEXT,
  previous_position INTEGER,
  best_position INTEGER,
  checked_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (project_id, keyword, location_code, language_code)
);
CREATE INDEX IF NOT EXISTS tracked_task ON tracked_keywords (task_id);

-- One finished check of one tracked keyword. Kept forever: it is the rank history.
CREATE TABLE IF NOT EXISTS rank_checks (
  id TEXT PRIMARY KEY,
  keyword_id TEXT NOT NULL REFERENCES tracked_keywords (id) ON DELETE CASCADE,
  position INTEGER,
  url TEXT,
  depth INTEGER NOT NULL,
  -- The first page as it was that day: [{ position, domain, url, title }].
  top TEXT NOT NULL DEFAULT '[]',
  -- SERP features on the page that day (ai_overview, people_also_ask, ...).
  features TEXT NOT NULL DEFAULT '[]',
  checked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS rank_checks_keyword ON rank_checks (keyword_id, checked_at);

-- A crawl of a project's site.
CREATE TABLE IF NOT EXISTS audits (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  task_id TEXT,
  status TEXT NOT NULL DEFAULT 'crawling' CHECK (status IN ('crawling', 'done', 'failed')),
  max_pages INTEGER NOT NULL,
  javascript INTEGER NOT NULL DEFAULT 0,
  pages_crawled INTEGER NOT NULL DEFAULT 0,
  score REAL,
  -- The finished crawl's summary as the app shows it: issue counts, site checks.
  summary TEXT,
  error TEXT,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS audits_project ON audits (project_id, started_at);

-- A keyword list: a name and the market its keywords' numbers are for. No cap
-- on how many lists or how many keywords each holds.
CREATE TABLE IF NOT EXISTS keyword_lists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  location_code INTEGER NOT NULL,
  language_code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One keyword in a list, with its numbers as DataForSEO gave them at checked_at
-- (NULL until they were looked up).
CREATE TABLE IF NOT EXISTS list_keywords (
  list_id TEXT NOT NULL REFERENCES keyword_lists (id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  volume INTEGER,
  kd INTEGER,
  cpc REAL,
  -- Search volume change over the last year, in percent.
  trend REAL,
  intent TEXT,
  -- The rest of the keyword as the tables show it: { intents, cluster, months, competition, ref_domains }.
  data TEXT NOT NULL DEFAULT '{}',
  checked_at TEXT,
  added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (list_id, keyword)
);
CREATE INDEX IF NOT EXISTS list_keywords_volume ON list_keywords (list_id, volume);
CREATE INDEX IF NOT EXISTS list_keywords_checked ON list_keywords (list_id, checked_at);
