import "server-only";
import { all, get, nowIso, run } from "@/lib/db";
import { mapLimit } from "@/lib/http";
import { normalizeKey } from "@/lib/text";
import { log } from "@/lib/log";
import { matchJob, titleRelevance, type CandidateFacts, type JobFacts, type MatchResult } from "../matching/match";
import { findSkills } from "../matching/skills";
import { extractRequirements } from "../matching/match";
import { activeResume, candidateFacts, getProfile } from "../profile/repo";
import { detectBoard } from "../jobs/sources";
import { listBoards, registerBoardsFromUrl, syncDueBoards } from "../jobs/sync";
import type { JobRow } from "../jobs/types";
import { displayCompany } from "../shortlists/anon";
import { companyMomentum, vacancySignal, type Momentum, type Vacancy } from "./signals";

const titleKey = (t: string) => normalizeKey(t.replace(/\s*[(\[].*$/, ""));

/** Real-vacancy check for a batch of jobs, from the employer's own dates and JobReach's own sightings of their board. */
export function vacanciesFor(jobs: JobRow[], now = Date.now()): Map<number, Vacancy> {
  const boardSince = new Map(listBoards().map((b) => [b.id, b.discovered_at]));
  const companyIds = [...new Set(jobs.map((j) => j.company_id).filter((id): id is number => id != null))];
  const closed = companyIds.length
    ? all<{ company_id: number; title: string; last_seen_at: string }>(
        `SELECT company_id, title, last_seen_at FROM jobs WHERE status = 'CLOSED' AND company_id IN (${companyIds.join(",")})`,
      )
    : [];
  const closedAt = new Map<string, string>();
  for (const c of closed) closedAt.set(`${c.company_id}|${titleKey(c.title)}`, c.last_seen_at);

  const out = new Map<number, Vacancy>();
  for (const j of jobs) {
    const before = j.company_id != null ? closedAt.get(`${j.company_id}|${titleKey(j.title)}`) : undefined;
    out.set(
      j.id,
      vacancySignal(
        {
          title: j.title,
          source: j.source,
          postedAt: j.posted_at,
          sourceUpdatedAt: j.source_updated_at,
          retrievedAt: j.retrieved_at,
          boardSince: j.job_source_id != null ? (boardSince.get(j.job_source_id) ?? null) : null,
          // a repost: the same role was taken down before this listing was first seen
          repostedAfter: before && Date.parse(before) < Date.parse(j.retrieved_at) ? before : null,
        },
        now,
      ),
    );
  }
  return out;
}

export interface RadarCompany {
  companyId: number;
  name: string;
  domain: string | null;
  boardUrl: string;
  momentum: Momentum;
  newRoles: { id: number; title: string; ageDays: number; url: string }[];
  fits: { candidates: number; roles: number };
  /** Open roles with candidates who fit, most first: what a shortlist can be built for. */
  shortlistable: { jobId: number; title: string; candidates: number; best: string; shortlistToken: string | null }[];
  contact: { email: string; verified: boolean; evidenceUrl: string | null } | null;
  intro: { subject: string; body: string };
}

export interface Radar {
  companies: RadarCompany[];
  totals: { companies: number; open: number; fresh: number; stale: number; undated: number };
  watchingSince: string | null;
  candidates: number;
}

export interface Candidate { userId: number; roles: string[]; skills: Set<string>; facts: CandidateFacts }

/** Candidates who opted in to shortlists: their target roles and skills (profile + resume). */
export function candidatePool(): Candidate[] {
  return all<{ user_id: number }>("SELECT user_id FROM candidate_profiles WHERE open_to_shortlists = 1").map(({ user_id: id }) => {
    const p = getProfile(id);
    const resume = p.useResumeForMatching ? activeResume(id) : undefined;
    const skills = [...p.skills, ...(resume?.extracted_text ? findSkills(resume.extracted_text) : [])];
    return { userId: id, roles: p.preferredRoles, skills: new Set(skills.map(normalizeKey)), facts: candidateFacts(id).facts };
  }).filter((c) => c.roles.length || c.skills.size);
}

/** A candidate fits a role when the title is one they want, or is close to one and asks for three of their skills. */
export function fits(c: Candidate, job: JobRow): boolean {
  const title = c.roles.length ? titleRelevance(job.title, c.roles) : 0;
  if (title >= 0.67) return true;
  return title >= 0.34 && extractRequirements(`${job.title}\n${job.description_text}`).filter((r) => c.skills.has(normalizeKey(r.skill))).length >= 3;
}

export const jobFacts = (job: JobRow): JobFacts => ({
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
  sourceLabel: job.source,
});

/** Who a company would actually want to see for this role: candidates who fit and score Fit or better, best first. */
export function shortlistMatches(job: JobRow, pool: Candidate[]): { userId: number; match: MatchResult }[] {
  return pool
    .filter((c) => fits(c, job))
    .map((c) => ({ userId: c.userId, match: matchJob(jobFacts(job), c.facts) }))
    .filter((x) => x.match.label === "Strong fit" || x.match.label === "Fit")
    .sort((a, b) => b.match.score - a.match.score);
}

const INDIA = /\b(india|bengaluru|bangalore|mumbai|delhi|new delhi|pune|hyderabad|chennai|gurgaon|gurugram|noida|kolkata|ahmedabad)\b/i;
export type RadarWhere = "all" | "india" | "remote";
const inWhere = (j: JobRow, w: RadarWhere) =>
  w === "all" || (w === "remote" ? j.work_arrangement === "REMOTE" : INDIA.test(j.location ?? ""));

function introNote(name: string, m: Momentum, roles: string[], fit: { candidates: number; roles: number }) {
  const list = roles.slice(0, 3).join(", ");
  const lines = [
    `Hi ${name} team,`,
    "",
    `You've opened ${m.new14 === 1 ? "a new role" : `${m.new14} new roles`} in the last two weeks${list ? ` (${list})` : ""}.`,
    "",
    "I'm with JobReach. JobReach is an AI job agent: candidates tell it what they want, and it explains, line by line, why each person fits a role. Companies get a short list with the reasons, both sides opt in before an introduction, and you pay only when you hire.",
  ];
  if (fit.candidates > 0) lines.push("", `Right now ${fit.candidates === 1 ? "one person" : `${fit.candidates} people`} on JobReach ${fit.candidates === 1 ? "fits" : "fit"} ${fit.roles === 1 ? "one of your open roles" : `${fit.roles} of your open roles`}.`);
  lines.push("", "Would a short call this week be useful?");
  return { subject: `Candidates for ${roles[0] ?? "your open roles"} at ${name}`, body: lines.join("\n") };
}

/**
 * Companies hiring hardest right now, from their own boards, ranked by momentum, with how many candidates on JobReach
 * fit and a public hiring contact when one was found. This is the list for JobReach's company side to call first.
 */
export async function buildRadar(where: RadarWhere = "all", now = Date.now()): Promise<Radar> {
  await syncDueBoards();
  const open = all<JobRow>("SELECT * FROM jobs WHERE status = 'OPEN' AND job_source_id IS NOT NULL AND company_id IS NOT NULL AND created_by_user_id IS NULL").filter((j) => inWhere(j, where));
  const vac = vacanciesFor(open, now);
  const since = new Date(now - 30 * 86_400_000).toISOString();
  const closed30 = new Map<number, number>();
  for (const j of all<JobRow>("SELECT * FROM jobs WHERE status = 'CLOSED' AND job_source_id IS NOT NULL AND company_id IS NOT NULL AND last_seen_at >= ?", since)) {
    if (inWhere(j, where)) closed30.set(j.company_id!, (closed30.get(j.company_id!) ?? 0) + 1);
  }
  const pool = candidatePool();
  const boards = listBoards();
  const shortlisted = new Map(all<{ job_id: number; token: string }>("SELECT job_id, token FROM shortlists").map((x) => [x.job_id, x.token]));

  const byCompany = new Map<number, JobRow[]>();
  for (const j of open) byCompany.set(j.company_id!, [...(byCompany.get(j.company_id!) ?? []), j]);

  const companies: RadarCompany[] = [];
  for (const [companyId, jobs] of byCompany) {
    const m = companyMomentum(jobs.map((j) => ({ title: j.title, department: j.department, vacancy: vac.get(j.id)! })), closed30.get(companyId) ?? 0);
    const fresh = jobs
      .filter((j) => (vac.get(j.id)!.ageDays ?? 99) <= 14 && vac.get(j.id)!.verdict !== "stale")
      .sort((a, b) => vac.get(a.id)!.ageDays! - vac.get(b.id)!.ageDays!);
    const fitting = jobs.filter((j) => vac.get(j.id)!.verdict !== "stale" && pool.some((c) => fits(c, j)));
    const fitCandidates = pool.filter((c) => fitting.some((j) => fits(c, j))).length;
    const shortlistable = fitting
      .map((j) => ({ j, m: shortlistMatches(j, pool) }))
      .filter((x) => x.m.length)
      .map(({ j, m }) => ({ jobId: j.id, title: j.title, candidates: Math.min(m.length, 3), best: m[0].match.label, score: m[0].match.score, shortlistToken: shortlisted.get(j.id) ?? null }))
      .sort((a, b) => b.score - a.score || b.candidates - a.candidates)
      .slice(0, 3);
    const company = get<{ name: string; domain: string | null }>("SELECT name, domain FROM companies WHERE id = ?", companyId);
    const contact = get<{ email: string; verification_status: string; source_url: string | null }>(
      `SELECT c.email, c.verification_status, e.source_url FROM hiring_contacts c LEFT JOIN contact_evidence e ON e.contact_id = c.id
       WHERE c.company_id = ? AND c.owner_user_id IS NULL AND c.email IS NOT NULL AND c.verification_status <> 'UNAVAILABLE'
       ORDER BY c.verification_status = 'VERIFIED_PUBLIC_SOURCE' DESC LIMIT 1`,
      companyId,
    );
    const board = boards.find((b) => b.id === jobs[0].job_source_id);
    const name = displayCompany(company?.name ?? jobs[0].company_name);
    const fit = { candidates: fitCandidates, roles: fitting.length };
    companies.push({
      companyId,
      name,
      domain: company?.domain ?? null,
      boardUrl: board?.careers_url ?? jobs[0].listing_url,
      momentum: m,
      newRoles: fresh.slice(0, 4).map((j) => ({ id: j.id, title: j.title, ageDays: vac.get(j.id)!.ageDays!, url: j.listing_url })),
      fits: fit,
      shortlistable,
      contact: contact ? { email: contact.email, verified: contact.verification_status === "VERIFIED_PUBLIC_SOURCE", evidenceUrl: contact.source_url } : null,
      intro: introNote(name, m, [...new Set(fresh.map((j) => j.title))], fit),
    });
  }
  companies.sort((a, b) => b.momentum.score - a.momentum.score || b.fits.roles - a.fits.roles);

  const verdicts = [...vac.values()];
  return {
    companies,
    totals: {
      companies: companies.length,
      open: open.length,
      fresh: verdicts.filter((v) => v.verdict === "fresh").length,
      stale: verdicts.filter((v) => v.verdict === "stale").length,
      undated: verdicts.filter((v) => v.verdict === "unknown").length,
    },
    watchingSince: boards.length ? boards.map((b) => b.discovered_at).sort()[0] : null,
    candidates: pool.length,
  };
}

const ATS_LINK = /https?:\/\/(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/[^\s"'<>)]+|https?:\/\/jobs\.(?:eu\.)?lever\.co\/[^\s"'<>)]+|https?:\/\/jobs\.ashbyhq\.com\/[^\s"'<>)]+/gi;

/**
 * More companies to watch, without guessing: board links that employers themselves put in their Hacker News
 * "Who is hiring?" posts. Each is read through the official board API. At most once a day.
 */
export async function discoverBoardsFromPosts(): Promise<{ added: number; checked: number }> {
  const last = get<{ fetched_at: string }>("SELECT fetched_at FROM search_cache WHERE cache_key = 'radar:boards'");
  if (last && Date.now() - Date.parse(last.fetched_at) < 86_400_000) return { added: 0, checked: 0 };
  const known = new Set(listBoards().map((b) => `${b.provider}:${b.token.toLowerCase()}`));
  const found = new Map<string, { url: string; company: string }>();
  for (const j of all<{ description_text: string; apply_url: string; company_name: string }>("SELECT description_text, apply_url, company_name FROM jobs WHERE source = 'hn' AND status = 'OPEN'")) {
    for (const link of `${j.apply_url} ${j.description_text}`.match(ATS_LINK) ?? []) {
      let url: URL;
      try { url = new URL(link); } catch { continue; }
      const hit = detectBoard(url);
      const key = hit && `${hit.provider.name}:${hit.token.toLowerCase()}`;
      if (key && !known.has(key) && !found.has(key)) found.set(key, { url: hit.provider.boardUrl(hit.token, hit.region), company: j.company_name });
    }
  }
  let added = 0;
  await mapLimit([...found.values()], 4, async ({ url, company }) => {
    const res = await registerBoardsFromUrl(url, company);
    if (res.ok) added++;
    else log.info("radar_board_skipped", { reason: res.message.slice(0, 80) });
  });
  run(
    "INSERT INTO search_cache (cache_key, job_ids, fetched_at) VALUES ('radar:boards', '[]', ?) ON CONFLICT (cache_key) DO UPDATE SET fetched_at = excluded.fetched_at",
    nowIso(),
  );
  return { added, checked: found.size };
}
