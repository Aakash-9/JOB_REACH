import "server-only";
import { z } from "zod";
import { all, get, nowIso, parseJson, run } from "@/lib/db";
import { ProviderError } from "@/lib/http";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { normalizeKey, splitList } from "@/lib/text";
import { matchJob, titleRelevance, type MatchResult } from "../matching/match";
import { candidateFacts } from "../profile/repo";
import { dedupeJobs } from "./dedupe";
import { refreshFreshness, upsertJobs } from "./repo";
import { searchProviders } from "./sources/aggregators";
import { syncDueBoards } from "./sync";
import { EMPLOYMENT_TYPES, WORK_ARRANGEMENTS, type JobRow, type JobSourceName } from "./types";

export const LEVELS = ["INTERN", "ENTRY", "MID", "SENIOR", "LEAD"] as const;
export type Level = (typeof LEVELS)[number];

const csv = <T extends string>(allowed: readonly T[]) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (Array.isArray(v) ? v : (v ?? "").split(",")).map((x) => x.trim()).filter((x): x is T => (allowed as readonly string[]).includes(x)));

/** Search form / URL params. Everything optional; validated here, at the boundary. */
export const SearchParamsSchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  skills: z.string().trim().max(300).optional().default(""),
  location: z.string().trim().max(80).optional().default(""),
  country: z.string().trim().max(60).optional().default(""),
  company: z.string().trim().max(80).optional().default(""),
  arrangement: csv(WORK_ARRANGEMENTS.filter((a) => a !== "UNKNOWN")),
  type: csv(EMPLOYMENT_TYPES.filter((t) => t !== "UNKNOWN")),
  level: z.enum(LEVELS).optional().catch(undefined),
  minSalary: z.coerce.number().int().positive().max(100_000_000).optional().catch(undefined),
  days: z.coerce.number().int().min(1).max(365).optional().catch(undefined),
  verifiedOnly: z.preprocess((v) => v === "1" || v === "on" || v === true, z.boolean()).optional().default(false),
});
export type SearchParams = z.infer<typeof SearchParamsSchema>;

export const SOURCE_LABEL: Record<JobSourceName, string> = {
  greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", hn: "HN Who is hiring", himalayas: "Himalayas", jooble: "Jooble", manual: "Added by you",
};

export interface JobCard {
  job: JobRow;
  match: MatchResult;
  alsoListedOn: { source: string; url: string }[];
}

export interface SearchResult {
  cards: JobCard[];
  considered: number;
  notices: string[];
}

/** Explicit seniority words in the title or source level. null when nothing says. */
export function detectLevel(job: Pick<JobRow, "title" | "experience_level" | "employment_type">): Level | null {
  if (job.employment_type === "INTERNSHIP") return "INTERN";
  const s = `${job.title} ${job.experience_level ?? ""}`.toLowerCase();
  if (/\b(principal|staff|lead|head of|director|vp|manager)\b/.test(s)) return "LEAD";
  if (/\b(senior|sr\.?|expert)\b/.test(s)) return "SENIOR";
  if (/\b(junior|jr\.?|entry|graduate|new grad|associate)\b/.test(s)) return "ENTRY";
  if (/\b(mid|intermediate)\b/.test(s)) return "MID";
  return null;
}

async function queryProviders(userId: number, p: SearchParams, notices: string[]): Promise<Set<number>> {
  const fromQuery = new Set<number>();
  if (!p.q) return fromQuery;
  for (const provider of searchProviders) {
    if (!provider.isConfigured()) continue;
    const key = `${provider.name}:${normalizeKey(p.q)}|${normalizeKey(p.location)}${p.country ? `|c:${normalizeKey(p.country)}` : ""}`;
    const cached = get<{ job_ids: string; fetched_at: string }>("SELECT job_ids, fetched_at FROM search_cache WHERE cache_key = ?", key);
    if (cached && Date.now() - Date.parse(cached.fetched_at) < provider.cacheMs) {
      parseJson<number[]>(cached.job_ids, []).forEach((id) => fromQuery.add(id));
      continue;
    }
    if (!rateLimit(`search:${provider.name}:${userId}`, 20, 60 * 60 * 1000)) {
      notices.push(`${provider.label}: hourly search limit reached; showing already-saved results.`);
      continue;
    }
    try {
      const jobs = await provider.search({ q: p.q, location: p.location || undefined, country: p.country || undefined });
      const ids = upsertJobs(jobs, { status: provider.listsOnlyOpenJobs ? "OPEN" : "UNVERIFIED", verified: provider.listsOnlyOpenJobs });
      run(
        "INSERT INTO search_cache (cache_key, job_ids, fetched_at) VALUES (?, ?, ?) ON CONFLICT (cache_key) DO UPDATE SET job_ids = excluded.job_ids, fetched_at = excluded.fetched_at",
        key, JSON.stringify(ids), nowIso(),
      );
      ids.forEach((id) => fromQuery.add(id));
    } catch (e) {
      const msg = e instanceof ProviderError ? e.message : "unexpected error";
      log.warn("search_provider_failed", { provider: provider.name });
      notices.push(`${provider.label} is unavailable right now (${msg}). Results from other sources are still shown.`);
      if (cached) parseJson<number[]>(cached.job_ids, []).forEach((id) => fromQuery.add(id));
    }
  }
  return fromQuery;
}

export async function searchJobs(userId: number, p: SearchParams, limit = 60): Promise<SearchResult> {
  const notices: string[] = [];
  refreshFreshness();
  const syncs = await syncDueBoards();
  for (const s of syncs) if (!s.ok) notices.push(`Couldn't refresh ${s.message}. Its jobs keep their last known status.`);
  const { facts, profile } = candidateFacts(userId);
  // No keyword typed: still search the aggregators, for the first role the candidate wants.
  const role = p.q ? "" : (profile.preferredRoles[0] ?? "");
  const fromQuery = await queryProviders(userId, role ? { ...p, q: role } : p, notices);
  if (role && fromQuery.size) notices.push(`Also searched ${searchProviders.filter((x) => x.isConfigured()).map((x) => x.label).join(" and ")} for “${role}”, the first role in your profile.`);

  // Structured filters = dealbreakers. Unknown values are NOT excluded; they're flagged in the match explanation.
  const where = ["(created_by_user_id IS NULL OR created_by_user_id = ?)", p.verifiedOnly ? "status = 'OPEN'" : "status <> 'CLOSED'"];
  const args: (string | number)[] = [userId];
  if (p.arrangement.length) {
    where.push(`work_arrangement IN (${p.arrangement.map(() => "?").join(",")}, 'UNKNOWN')`);
    args.push(...p.arrangement);
  }
  if (p.type.length) {
    where.push(`employment_type IN (${p.type.map(() => "?").join(",")}, 'UNKNOWN')`);
    args.push(...p.type);
  }
  if (p.location) {
    where.push(`(location LIKE ? ${p.arrangement.includes("REMOTE") ? "OR work_arrangement = 'REMOTE'" : ""})`);
    args.push(`%${p.location}%`);
  }
  if (p.company) {
    where.push("company_name LIKE ?");
    args.push(`%${p.company}%`);
  }
  if (p.minSalary) {
    where.push("(salary_max IS NULL OR salary_max >= ?)");
    args.push(p.minSalary);
  }
  if (p.days) {
    where.push("(COALESCE(posted_at, source_updated_at) IS NULL OR COALESCE(posted_at, source_updated_at) >= ?)");
    args.push(new Date(Date.now() - p.days * 86_400_000).toISOString());
  }
  const terms = normalizeKey(p.q).split(" ").filter((t) => t.length > 1);
  if (terms.length) {
    where.push(`(${terms.map(() => "(title LIKE ? OR description_text LIKE ?)").join(" OR ")}${fromQuery.size ? ` OR id IN (${[...fromQuery].join(",")})` : ""})`);
    for (const t of terms) args.push(`%${t}%`, `%${t}%`);
  }
  // ponytail: LIKE scan over a few thousand rows is instant; add SQLite FTS5 if the table grows past ~100k jobs.
  const rows = all<JobRow>(`SELECT * FROM jobs WHERE ${where.join(" AND ")} ORDER BY COALESCE(posted_at, source_updated_at, retrieved_at) DESC LIMIT 3000`, ...args);

  const searchSkills = splitList(p.skills);
  const matchFacts = { ...facts, profileSkills: [...new Set([...facts.profileSkills, ...searchSkills])] };

  const relevant = rows.filter((job) => {
    if (p.level && detectLevel(job) && detectLevel(job) !== p.level) return false;
    if (!terms.length) return true;
    if (fromQuery.has(job.id) || titleRelevance(job.title, [p.q]) >= 0.5) return true;
    const text = normalizeKey(`${job.title} ${job.description_text}`);
    return terms.every((t) => text.includes(t));
  });

  const scored = new Map<number, MatchResult>();
  for (const job of relevant) {
    const m = matchJob(
      {
        title: job.title,
        descriptionText: job.description_text,
        descriptionIsSnippet: !!job.description_is_snippet,
        location: job.location,
        workArrangement: job.work_arrangement,
        employmentType: job.employment_type,
        salaryMin: job.salary_min,
        salaryMax: job.salary_max,
        salaryCurrency: job.salary_currency,
        salaryText: job.salary_text,
        sourceLabel: SOURCE_LABEL[job.source],
      },
      matchFacts,
      { query: p.q || undefined },
    );
    if (searchSkills.length && !m.requirements.some((r) => searchSkills.some((s) => normalizeKey(s) === normalizeKey(r.skill)))) continue;
    scored.set(job.id, m);
  }

  const cards: JobCard[] = dedupeJobs(relevant.filter((j) => scored.has(j.id))).map(({ primary, duplicates }) => ({
    job: primary,
    match: scored.get(primary.id)!,
    alsoListedOn: duplicates.map((d) => ({ source: SOURCE_LABEL[d.source], url: d.listing_url })),
  }));
  const fresh = (j: JobRow) => j.posted_at ?? j.source_updated_at ?? j.retrieved_at;
  cards.sort((a, b) => b.match.score - a.match.score || fresh(b.job).localeCompare(fresh(a.job)) || a.job.id - b.job.id);
  return { cards: cards.slice(0, limit), considered: cards.length, notices };
}

// ---------- saved searches ----------

export const listSavedSearches = (userId: number) =>
  all<{ id: number; name: string; params: string }>("SELECT id, name, params FROM search_preferences WHERE user_id = ? ORDER BY name", userId);

export function saveSearch(userId: number, name: string, params: Record<string, string>) {
  run(
    "INSERT INTO search_preferences (user_id, name, params, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, name) DO UPDATE SET params = excluded.params",
    userId, name, JSON.stringify(params), nowIso(),
  );
}

export const deleteSavedSearch = (userId: number, id: number) => run("DELETE FROM search_preferences WHERE id = ? AND user_id = ?", id, userId);
