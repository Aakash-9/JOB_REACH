-- JobReach schema (SQLite). All timestamps are ISO-8601 UTC strings.
-- ponytail: SQLite keeps the demo zero-setup; the SQL is plain enough to port to Postgres.

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE candidate_profiles (
  user_id                 INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  headline                TEXT,
  skills                  TEXT NOT NULL DEFAULT '[]',   -- JSON string[]
  years_experience        REAL,
  experience_level        TEXT,                        -- INTERN | ENTRY | MID | SENIOR | LEAD
  preferred_roles         TEXT NOT NULL DEFAULT '[]',
  preferred_locations     TEXT NOT NULL DEFAULT '[]',
  work_arrangements       TEXT NOT NULL DEFAULT '[]',   -- REMOTE | HYBRID | ONSITE
  employment_types        TEXT NOT NULL DEFAULT '[]',   -- FULL_TIME | INTERNSHIP | ...
  min_salary              INTEGER,
  salary_currency         TEXT,
  linkedin_url            TEXT,
  use_resume_for_matching INTEGER NOT NULL DEFAULT 1,
  use_resume_for_outreach INTEGER NOT NULL DEFAULT 0,
  updated_at              TEXT NOT NULL
);

CREATE TABLE resumes (
  id             INTEGER PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename       TEXT NOT NULL,
  mime_type      TEXT NOT NULL,
  size_bytes     INTEGER NOT NULL,
  storage_path   TEXT NOT NULL,
  extracted_text TEXT,
  is_active      INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL
);
CREATE INDEX idx_resumes_user ON resumes(user_id);

CREATE TABLE companies (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL UNIQUE,
  domain     TEXT,              -- official domain, e.g. stripe.com (null = unknown)
  domain_source TEXT,           -- where the domain came from (careers page, apply URL, user)
  logo_url   TEXT,
  created_at TEXT NOT NULL
);

-- Registry of public ATS boards (Greenhouse board tokens, Lever sites, Ashby job boards).
CREATE TABLE job_sources (
  id              INTEGER PRIMARY KEY,
  provider        TEXT NOT NULL CHECK (provider IN ('greenhouse','lever','ashby')),
  token           TEXT NOT NULL,
  region          TEXT NOT NULL DEFAULT 'global',  -- lever: global | eu
  company_id      INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  careers_url     TEXT NOT NULL,
  discovered_from TEXT NOT NULL,                   -- the URL the token was found on
  discovered_at   TEXT NOT NULL,
  last_synced_at  TEXT,
  last_success_at TEXT,
  last_error      TEXT,
  job_count       INTEGER NOT NULL DEFAULT 0,
  active          INTEGER NOT NULL DEFAULT 1,
  UNIQUE (provider, token)
);

CREATE TABLE jobs (
  id                     INTEGER PRIMARY KEY,
  source                 TEXT NOT NULL,      -- greenhouse | lever | ashby | himalayas | jooble | manual
  external_id            TEXT NOT NULL,
  job_source_id          INTEGER REFERENCES job_sources(id) ON DELETE SET NULL,
  company_id             INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  company_name           TEXT NOT NULL,
  title                  TEXT NOT NULL,
  location               TEXT,
  work_arrangement       TEXT NOT NULL DEFAULT 'UNKNOWN',
  employment_type        TEXT NOT NULL DEFAULT 'UNKNOWN',
  experience_level       TEXT,
  salary_min             REAL,
  salary_max             REAL,
  salary_currency        TEXT,
  salary_period          TEXT,
  salary_text            TEXT,
  department             TEXT,
  description_text       TEXT NOT NULL DEFAULT '',
  description_is_snippet INTEGER NOT NULL DEFAULT 0,
  apply_url              TEXT NOT NULL,
  listing_url            TEXT NOT NULL,
  posted_at              TEXT,
  source_updated_at      TEXT,
  retrieved_at           TEXT NOT NULL,
  last_seen_at           TEXT NOT NULL,
  last_verified_at       TEXT,
  status                 TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (status IN ('OPEN','UNVERIFIED','STALE','CLOSED')),
  status_reason          TEXT,
  extra                  TEXT NOT NULL DEFAULT '{}',   -- provider fields worth keeping (JSON)
  created_by_user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE, -- manual imports stay private
  UNIQUE (source, external_id)
);
CREATE INDEX idx_jobs_source_board ON jobs(job_source_id);
CREATE INDEX idx_jobs_status ON jobs(status);
CREATE INDEX idx_jobs_company ON jobs(company_id);

CREATE TABLE hiring_contacts (
  id                  INTEGER PRIMARY KEY,
  company_id          INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  job_id              INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  owner_user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE, -- null = discovered from a public source, shared
  name                TEXT,
  title               TEXT,
  category            TEXT NOT NULL CHECK (category IN ('VACANCY_RECRUITER','DEPARTMENT_TA','RECRUITMENT_EMAIL','CAREERS_CONTACT','PUBLIC_PROFILE')),
  email               TEXT,
  profile_url         TEXT,
  company_url         TEXT,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('VERIFIED_PUBLIC_SOURCE','DOMAIN_CHECKED','UNVERIFIED','STALE','UNAVAILABLE')),
  dedupe_key          TEXT NOT NULL,
  discovered_at       TEXT NOT NULL,
  last_checked_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_contacts_dedupe ON hiring_contacts(company_id, IFNULL(owner_user_id, 0), dedupe_key);

CREATE TABLE contact_evidence (
  id          INTEGER PRIMARY KEY,
  contact_id  INTEGER NOT NULL REFERENCES hiring_contacts(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('JOB_POSTING','COMPANY_PAGE','SEARCH_RESULT','USER_PROVIDED')),
  source_url  TEXT NOT NULL,
  description TEXT NOT NULL,
  excerpt     TEXT,
  observed_at TEXT NOT NULL,
  UNIQUE (contact_id, source_url)
);

-- "Saved" is an application status, so there is no separate saved_jobs table.
CREATE TABLE applications (
  id                 INTEGER PRIMARY KEY,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id             INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  status             TEXT NOT NULL CHECK (status IN ('SAVED','READY_TO_APPLY','APPLIED','FOLLOW_UP_DUE','RESPONSE_RECEIVED','INTERVIEW','OFFER','REJECTED','CLOSED')),
  applied_at         TEXT,
  application_source TEXT,
  application_url    TEXT,
  resume_id          INTEGER REFERENCES resumes(id) ON DELETE SET NULL,
  contact_id         INTEGER REFERENCES hiring_contacts(id) ON DELETE SET NULL,
  notes              TEXT,
  last_contact_at    TEXT,
  next_follow_up_at  TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (user_id, job_id)
);
CREATE INDEX idx_applications_user ON applications(user_id, status);

CREATE TABLE application_events (
  id             INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type           TEXT NOT NULL,   -- CREATED | STATUS_CHANGED | NOTE | RESPONSE
  from_status    TEXT,
  to_status      TEXT,
  note           TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX idx_app_events_user ON application_events(user_id, created_at);

CREATE TABLE outreach_drafts (
  id             INTEGER PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  contact_id     INTEGER REFERENCES hiring_contacts(id) ON DELETE SET NULL,
  channel        TEXT NOT NULL CHECK (channel IN ('EMAIL','LINKEDIN')),
  subject        TEXT,
  body           TEXT NOT NULL,
  generated_by   TEXT NOT NULL,   -- TEMPLATE | AI
  status         TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SENT')),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  sent_at        TEXT
);
CREATE INDEX idx_drafts_user ON outreach_drafts(user_id, application_id);

-- Recorded only when the candidate confirms a message was actually sent (or a reply arrived).
CREATE TABLE outreach_events (
  id             INTEGER PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  draft_id       INTEGER REFERENCES outreach_drafts(id) ON DELETE SET NULL,
  contact_id     INTEGER REFERENCES hiring_contacts(id) ON DELETE SET NULL,
  channel        TEXT NOT NULL,
  event          TEXT NOT NULL CHECK (event IN ('SENT','REPLY_RECEIVED')),
  note           TEXT,
  occurred_at    TEXT NOT NULL
);
CREATE INDEX idx_outreach_events_user ON outreach_events(user_id, occurred_at);

CREATE TABLE search_preferences (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  params     TEXT NOT NULL,  -- JSON of the search form
  created_at TEXT NOT NULL,
  UNIQUE (user_id, name)
);

-- Cache of query-based provider calls (Himalayas, Jooble) so repeated searches don't burn quota.
CREATE TABLE search_cache (
  cache_key  TEXT PRIMARY KEY,
  job_ids    TEXT NOT NULL,  -- JSON number[]
  fetched_at TEXT NOT NULL
);
