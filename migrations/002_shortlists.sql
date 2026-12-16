-- Shortlists: JobReach sends a company 2-3 anonymised candidates for a role it has open now.
-- Both sides opt in before anyone is named: the company asks for an intro, then the candidate accepts.

ALTER TABLE users ADD COLUMN is_sample INTEGER NOT NULL DEFAULT 0;            -- labelled demo candidates
ALTER TABLE candidate_profiles ADD COLUMN open_to_shortlists INTEGER NOT NULL DEFAULT 0; -- candidate's opt-in

CREATE TABLE shortlists (
  id                 INTEGER PRIMARY KEY,
  token              TEXT NOT NULL UNIQUE,   -- the company's private link
  job_id             INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at         TEXT NOT NULL,
  sent_at            TEXT,                   -- the team confirmed they sent the link
  viewed_at          TEXT                    -- the company first opened it
);
CREATE INDEX idx_shortlists_job ON shortlists(job_id);

CREATE TABLE shortlist_candidates (
  id           INTEGER PRIMARY KEY,
  shortlist_id INTEGER NOT NULL REFERENCES shortlists(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label        TEXT NOT NULL,                -- "Candidate A"
  token        TEXT NOT NULL UNIQUE,         -- the candidate's private link
  score        INTEGER NOT NULL,
  -- SHORTLISTED → INTRO_REQUESTED → ACCEPTED | DECLINED → INTERVIEWING → HIRED | CLOSED
  stage        TEXT NOT NULL DEFAULT 'SHORTLISTED',
  salary       INTEGER,                      -- first-year base, typed by the team at hire
  currency     TEXT,
  hired_at     TEXT,
  updated_at   TEXT NOT NULL,
  UNIQUE (shortlist_id, user_id)
);
CREATE INDEX idx_shortlist_candidates_user ON shortlist_candidates(user_id);
