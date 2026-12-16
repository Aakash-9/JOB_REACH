import "server-only";
import { all, get, nowIso, parseJson, run, tx } from "@/lib/db";
import { companyKey, hostOf } from "@/lib/text";
import { PLATFORM_HOSTS } from "./sources";
import { UNKNOWN_COMPANY } from "./sources/aggregators";
import type { JobRow, JobStatus, NormalizedJob } from "./types";

export interface CompanyRow {
  id: number;
  name: string;
  name_key: string;
  domain: string | null;
  domain_source: string | null;
  logo_url: string | null;
}

/** Finds or creates a company by normalised name. Fills in domain/logo only when not already known. */
export function upsertCompany(name: string, opts: { domain?: string | null; domainSource?: string; logo?: string | null } = {}): CompanyRow | null {
  const key = companyKey(name);
  if (!key || name === UNKNOWN_COMPANY) return null;
  return tx(() => {
    let row = get<CompanyRow>("SELECT * FROM companies WHERE name_key = ?", key);
    if (!row) {
      const { lastId } = run("INSERT INTO companies (name, name_key, created_at) VALUES (?, ?, ?)", name.trim(), key, nowIso());
      row = get<CompanyRow>("SELECT * FROM companies WHERE id = ?", lastId)!;
    }
    if (opts.domain && !row.domain) {
      run("UPDATE companies SET domain = ?, domain_source = ? WHERE id = ?", opts.domain, opts.domainSource ?? null, row.id);
    }
    if (opts.logo && !row.logo_url) run("UPDATE companies SET logo_url = ? WHERE id = ?", opts.logo, row.id);
    return get<CompanyRow>("SELECT * FROM companies WHERE id = ?", row.id)!;
  });
}

/** An apply URL on the employer's own domain tells us its official domain. Platform hosts don't. */
export function employerDomainFromUrl(url: string | null | undefined): string | null {
  const host = hostOf(url);
  if (!host || PLATFORM_HOSTS.test(host)) return null;
  const parts = host.split(".");
  // careers.stripe.com → stripe.com ; keep 3 labels for co.uk-style domains
  return parts.length > 2 && parts.at(-2)!.length <= 3 ? parts.slice(-3).join(".") : parts.slice(-2).join(".");
}

export interface UpsertContext {
  jobSourceId?: number | null;
  companyId?: number | null;
  companyName?: string;
  status: JobStatus;
  verified: boolean;
  createdByUserId?: number | null;
}

/** Insert-or-update by (source, external_id). Returns the job ids in input order. Runs in one transaction. */
export function upsertJobs(jobs: NormalizedJob[], ctx: UpsertContext): number[] {
  const now = nowIso();
  return tx(() =>
    jobs.map((j) => {
      const companyName = ctx.companyName ?? j.companyName;
      const company =
        ctx.companyId != null
          ? { id: ctx.companyId }
          : upsertCompany(companyName, {
              domain: j.companyWebsite ? hostOf(j.companyWebsite) : employerDomainFromUrl(j.applyUrl),
              domainSource: j.companyWebsite ? "job source" : "apply URL",
              logo: j.companyLogo,
            });
      run(
        `INSERT INTO jobs (source, external_id, job_source_id, company_id, company_name, title, location, work_arrangement,
           employment_type, experience_level, salary_min, salary_max, salary_currency, salary_period, salary_text, department,
           description_text, description_is_snippet, apply_url, listing_url, posted_at, source_updated_at, retrieved_at,
           last_seen_at, last_verified_at, status, status_reason, extra, created_by_user_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?)
         ON CONFLICT (source, external_id) DO UPDATE SET
           job_source_id = COALESCE(excluded.job_source_id, jobs.job_source_id),
           company_id = COALESCE(excluded.company_id, jobs.company_id),
           company_name = excluded.company_name, title = excluded.title, location = excluded.location,
           work_arrangement = excluded.work_arrangement, employment_type = excluded.employment_type,
           experience_level = excluded.experience_level, salary_min = excluded.salary_min, salary_max = excluded.salary_max,
           salary_currency = excluded.salary_currency, salary_period = excluded.salary_period, salary_text = excluded.salary_text,
           department = excluded.department,
           description_text = CASE WHEN excluded.description_text <> '' THEN excluded.description_text ELSE jobs.description_text END,
           description_is_snippet = excluded.description_is_snippet, apply_url = excluded.apply_url,
           listing_url = excluded.listing_url, posted_at = COALESCE(excluded.posted_at, jobs.posted_at),
           source_updated_at = excluded.source_updated_at, last_seen_at = excluded.last_seen_at,
           last_verified_at = COALESCE(excluded.last_verified_at, jobs.last_verified_at),
           status = excluded.status, status_reason = NULL, extra = excluded.extra`,
        j.source, j.externalId, ctx.jobSourceId ?? null, company?.id ?? null, companyName, j.title, j.location,
        j.workArrangement, j.employmentType, j.experienceLevel, j.salary?.min ?? null, j.salary?.max ?? null,
        j.salary?.currency ?? null, j.salary?.period ?? null, j.salary?.text ?? null, j.department, j.descriptionText,
        j.descriptionIsSnippet ? 1 : 0, j.applyUrl, j.listingUrl, j.postedAt, j.sourceUpdatedAt, now, now,
        ctx.verified ? now : null, ctx.status, JSON.stringify(j.extra), ctx.createdByUserId ?? null,
      );
      return get<{ id: number }>("SELECT id FROM jobs WHERE source = ? AND external_id = ?", j.source, j.externalId)!.id;
    }),
  );
}

/** A job the user is allowed to see: public listings, or private imports they created. */
export function getJobForUser(jobId: number, userId: number): JobRow | undefined {
  return get<JobRow>("SELECT * FROM jobs WHERE id = ? AND (created_by_user_id IS NULL OR created_by_user_id = ?)", jobId, userId);
}

export function setJobStatus(jobId: number, status: JobStatus, reason: string | null, verified = false) {
  run(
    "UPDATE jobs SET status = ?, status_reason = ?, last_verified_at = CASE WHEN ? THEN ? ELSE last_verified_at END WHERE id = ?",
    status, reason, verified ? 1 : 0, nowIso(), jobId,
  );
}

const STALE_AFTER_MS = 72 * 60 * 60 * 1000;

/**
 * Freshness pass (cheap, run before searches):
 * - OPEN jobs not re-verified within 72h become STALE (we no longer know they're open).
 * - Jobs whose source published an expiry date in the past become CLOSED.
 */
export function refreshFreshness() {
  const now = nowIso();
  run(
    "UPDATE jobs SET status = 'STALE', status_reason = 'Not re-verified with the source in the last 72 hours' WHERE status = 'OPEN' AND (last_verified_at IS NULL OR last_verified_at < ?)",
    new Date(Date.now() - STALE_AFTER_MS).toISOString(),
  );
  run(
    "UPDATE jobs SET status = 'CLOSED', status_reason = 'Past the expiry date published by the source' WHERE status <> 'CLOSED' AND json_extract(extra, '$.expiresAt') IS NOT NULL AND json_extract(extra, '$.expiresAt') < ?",
    now,
  );
}

export const jobExtra = (job: JobRow) => parseJson<Record<string, unknown>>(job.extra, {});

export function getCompany(id: number | null) {
  return id == null ? undefined : get<CompanyRow>("SELECT * FROM companies WHERE id = ?", id);
}

export function countVisibleJobs(userId: number) {
  return get<{ n: number }>("SELECT COUNT(*) AS n FROM jobs WHERE status <> 'CLOSED' AND (created_by_user_id IS NULL OR created_by_user_id = ?)", userId)!.n;
}

export function listJobsByIds(ids: number[], userId: number): JobRow[] {
  if (!ids.length) return [];
  return all<JobRow>(
    `SELECT * FROM jobs WHERE id IN (${ids.map(() => "?").join(",")}) AND (created_by_user_id IS NULL OR created_by_user_id = ?)`,
    ...ids, userId,
  );
}
