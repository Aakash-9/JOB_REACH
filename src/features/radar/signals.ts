// Hiring Radar: is this a real, current vacancy, and which companies are hiring hardest right now?
// Pure functions over data the employers publish themselves (their own ATS boards). No guessing, no AI.

export type Verdict = "fresh" | "active" | "aging" | "stale" | "unknown";

export interface VacancyInput {
  title: string;
  source: string;
  postedAt: string | null; // employer's own posting date (Greenhouse first_published, Lever createdAt, HN comment time)
  sourceUpdatedAt: string | null; // Ashby: last published
  retrievedAt: string; // first time JobReach saw it
  boardSince: string | null; // when JobReach started watching this job's board
  repostedAfter: string | null; // the same role at this company was listed before and closed on this date
}

export interface Vacancy {
  verdict: Verdict;
  ageDays: number | null;
  /** One line a candidate can check: what the date is based on. */
  basis: string;
  reasons: string[];
}

const DAY = 86_400_000;
const days = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / DAY));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Titles that describe a standing talent pool rather than one opening. */
export const PIPELINE_TITLE = /\b(general application|talent (pool|community|network)|future (opportunit|opening|role)|expression of interest|open application|don'?t see|evergreen|always hiring|join our talent|submit your (resume|cv))/i;

export function vacancySignal(v: VacancyInput, now = Date.now()): Vacancy {
  const reasons: string[] = [];
  let ageDays: number | null = null;
  let basis = "Posting date not published";
  const where = v.source === "hn" ? "on Hacker News" : "on the company's own job board";

  if (v.postedAt) {
    ageDays = days(v.postedAt, now);
    basis = `Posted ${ageDays === 0 ? "today" : `${plural(ageDays, "day")} ago`} ${where}`;
  } else if (v.boardSince && Date.parse(v.retrievedAt) - Date.parse(v.boardSince) > 6 * 3_600_000) {
    // Not on the board when JobReach started watching it, so it appeared since: the first sighting dates it (to within a sync).
    ageDays = days(v.retrievedAt, now);
    basis = `Appeared on the company's board ${ageDays === 0 ? "today" : `${plural(ageDays, "day")} ago`}`;
  } else if (v.sourceUpdatedAt) {
    const since = days(v.sourceUpdatedAt, now);
    basis = `Last published ${plural(since, "day")} ago; original date not shown`;
    if (since > 90) ageDays = since; // at least this old
  }

  if (PIPELINE_TITLE.test(v.title)) reasons.push("Reads like a standing talent pool, not one opening.");
  if (v.repostedAfter) reasons.push(`Listed before and taken down on ${v.repostedAfter.slice(0, 10)}, then posted again.`);
  if (ageDays != null && ageDays > 90) reasons.push(`Open ${ageDays} days. Roles this old are often filled, paused or kept up for the pipeline.`);

  let verdict: Verdict =
    ageDays == null ? "unknown" : ageDays <= 7 ? "fresh" : ageDays <= 30 ? "active" : ageDays <= 90 ? "aging" : "stale";
  if (PIPELINE_TITLE.test(v.title)) verdict = "stale";
  else if (v.repostedAfter && (verdict === "fresh" || verdict === "active")) verdict = "aging";
  return { verdict, ageDays, basis, reasons };
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  fresh: "Fresh",
  active: "Active",
  aging: "Aging",
  stale: "Likely stale",
  unknown: "Live, undated",
};

export interface CompanyJob {
  title: string;
  department: string | null;
  vacancy: Vacancy;
}

export interface Momentum {
  open: number;
  new14: number;
  closed30: number;
  stale: number;
  medianAge: number | null;
  teams: string[];
  score: number;
  why: string;
}

/**
 * How hard is a company hiring right now? New roles in the last 14 days count most; roles taken down in the last
 * 30 days (usually filled or closed) show the team is moving; listings that look stale count against.
 * ponytail: linear score, tune weights once real placement outcomes exist to fit them against.
 */
export function companyMomentum(open: CompanyJob[], closed30: number): Momentum {
  const ages = open.map((j) => j.vacancy.ageDays).filter((a): a is number => a != null).sort((a, b) => a - b);
  const new14 = open.filter((j) => j.vacancy.ageDays != null && j.vacancy.ageDays <= 14).length;
  const stale = open.filter((j) => j.vacancy.verdict === "stale").length;
  const counts = new Map<string, number>();
  for (const j of open) if (j.department) counts.set(j.department, (counts.get(j.department) ?? 0) + 1);
  const teams = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d]) => d);
  const score = new14 * 3 + closed30 * 2 + Math.min(open.length, 20) * 0.5 - stale;
  const parts = [new14 && `${plural(new14, "new role")} in 14 days`, closed30 && `${closed30} taken down in 30 days`, `${open.length} open`].filter(Boolean);
  return { open: open.length, new14, closed30, stale, medianAge: ages.length ? ages[Math.floor(ages.length / 2)] : null, teams, score, why: parts.join(" · ") };
}
