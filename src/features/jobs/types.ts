export const WORK_ARRANGEMENTS = ["REMOTE", "HYBRID", "ONSITE", "UNKNOWN"] as const;
export type WorkArrangement = (typeof WORK_ARRANGEMENTS)[number];

export const EMPLOYMENT_TYPES = ["FULL_TIME", "PART_TIME", "CONTRACT", "INTERNSHIP", "TEMPORARY", "UNKNOWN"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export type JobStatus = "OPEN" | "UNVERIFIED" | "STALE" | "CLOSED";

export type BoardProviderName = "greenhouse" | "lever" | "ashby";
export type JobSourceName = BoardProviderName | "hn" | "himalayas" | "jooble" | "manual";

export interface Salary {
  min: number | null;
  max: number | null;
  currency: string | null;
  period: string | null; // year | month | hour ...
  text: string | null; // as published
}

/** Provider-independent job. Every adapter returns this; nothing else in the app sees provider formats. */
export interface NormalizedJob {
  source: JobSourceName;
  externalId: string;
  title: string;
  companyName: string;
  companyWebsite: string | null;
  companyLogo: string | null;
  location: string | null;
  workArrangement: WorkArrangement;
  employmentType: EmploymentType;
  experienceLevel: string | null;
  salary: Salary | null;
  department: string | null;
  descriptionText: string;
  /** true when the source only gives an excerpt (aggregators) */
  descriptionIsSnippet: boolean;
  applyUrl: string;
  listingUrl: string;
  postedAt: string | null;
  sourceUpdatedAt: string | null;
  /** Provider fields worth keeping (requisition id, team, etc.). Small values only. */
  extra: Record<string, unknown>;
}

export interface JobRow {
  id: number;
  source: JobSourceName;
  external_id: string;
  job_source_id: number | null;
  company_id: number | null;
  company_name: string;
  title: string;
  location: string | null;
  work_arrangement: WorkArrangement;
  employment_type: EmploymentType;
  experience_level: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string | null;
  salary_text: string | null;
  department: string | null;
  description_text: string;
  description_is_snippet: number;
  apply_url: string;
  listing_url: string;
  posted_at: string | null;
  source_updated_at: string | null;
  retrieved_at: string;
  last_seen_at: string;
  last_verified_at: string | null;
  status: JobStatus;
  status_reason: string | null;
  extra: string;
  created_by_user_id: number | null;
}

export interface SearchQuery {
  q: string;
  location?: string;
  /** Country the candidate can work from; providers that support it return only jobs open to it. */
  country?: string;
  remoteOnly?: boolean;
}

/** Company-specific public ATS board (Greenhouse, Lever, Ashby). There is no global search on these. */
export interface BoardProvider {
  name: BoardProviderName;
  label: string;
  /** Extracts the board token from a board / job URL, or null if the URL isn't this provider's. */
  parseBoardUrl(url: URL): { token: string; region?: string; jobId?: string } | null;
  /** Public board URL for a token (used as the careers URL when we only know the token). */
  boardUrl(token: string, region?: string): string;
  /** All currently published jobs. Throws ProviderError. */
  listJobs(token: string, region?: string): Promise<NormalizedJob[]>;
  /** One job, or null if the provider says it's gone. Throws ProviderError for anything else. */
  getJob?(token: string, externalId: string, region?: string): Promise<NormalizedJob | null>;
}

/** Keyword search provider (aggregators). Optional: the app works when none is configured. */
export interface SearchProvider {
  name: "himalayas" | "jooble";
  label: string;
  /** Cache lifetime for identical queries. */
  cacheMs: number;
  /** true when results are the source's live feed (so a hit means "listed now"); false for aggregators of other sites. */
  listsOnlyOpenJobs: boolean;
  isConfigured(): boolean;
  search(q: SearchQuery): Promise<NormalizedJob[]>;
  /** Checks whether one job is still open: true/false, or null when the provider can't tell. */
  verify?(job: JobRow): Promise<boolean | null>;
}
