CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hash TEXT UNIQUE NOT NULL,          -- dedupe key: employer|title|city
  title TEXT NOT NULL,
  employer TEXT,
  location TEXT,
  url TEXT,
  source TEXT,                        -- adzuna (later: jsearch, employer slugs)
  posted_date TEXT,
  salary_min REAL,
  salary_max REAL,
  description TEXT,
  lat REAL,                           -- from source geo data; powers the map view
  lng REAL,
  -- Claude scoring output
  score INTEGER,                      -- 1-10 fit
  hours_countable TEXT,               -- yes | no | unclear
  setting TEXT,                       -- outpatient | inpatient | snf | pediatric | home_health | other
  why TEXT,                           -- one-line rationale
  -- workflow
  status TEXT DEFAULT 'new',          -- new | seen | applied | rejected
  saved INTEGER DEFAULT 0,            -- bookmarked for future reference
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_score ON jobs(score);

-- Pipeline run log: detects silently-dead sources
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ran_at TEXT DEFAULT (datetime('now')),
  source TEXT,
  fetched INTEGER,
  inserted INTEGER,
  scored INTEGER,
  error TEXT
);
