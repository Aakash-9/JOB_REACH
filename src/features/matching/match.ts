import { normalizeKey, titleKey, uniq } from "@/lib/text";
import type { EmploymentType, WorkArrangement } from "../jobs/types";
import { findSkills } from "./skills";

// ponytail: common old/new city names only; a geo database if users need real place matching
const PLACE_ALIASES: [RegExp, string][] = [[/\bbengaluru\b/g, "bangalore"], [/\bbombay\b/g, "mumbai"], [/\bgurugram\b/g, "gurgaon"], [/\bmadras\b/g, "chennai"], [/\bcalcutta\b/g, "kolkata"], [/\bnew york city\b/g, "new york"], [/\bnyc\b/g, "new york"], [/\bsf\b/g, "san francisco"]];
const placeKey = (s: string | null | undefined) => PLACE_ALIASES.reduce((k, [re, to]) => k.replace(re, to), normalizeKey(s));
export const placeMatches = (location: string | null, prefs: string[]) => prefs.some((p) => placeKey(location).includes(placeKey(p)));

// Deterministic, explainable job matching. No LLM: same inputs → same score and the same sentences.

export interface CandidateFacts {
  profileSkills: string[]; // stated by the candidate
  resumeSkills: string[]; // found in the resume text (only when the candidate allows resume use)
  yearsExperience: number | null;
  preferredRoles: string[];
  preferredLocations: string[];
  workArrangements: WorkArrangement[]; // empty = no preference
  employmentTypes: EmploymentType[]; // empty = no preference
  minSalary: number | null;
  salaryCurrency: string | null;
}

export interface JobFacts {
  title: string;
  descriptionText: string;
  descriptionIsSnippet: boolean;
  location: string | null;
  workArrangement: WorkArrangement;
  employmentType: EmploymentType;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryText: string | null;
  sourceLabel: string;
}

export type Importance = "required" | "preferred" | "mentioned";

export interface Requirement {
  skill: string;
  importance: Importance;
  /** Where the candidate's information shows this skill. null = not mentioned in it (which is not the same as "doesn't have it"). */
  evidence: "profile" | "resume" | null;
}

export type FitLabel = "Strong fit" | "Fit" | "Stretch" | "Low fit";

export interface MatchResult {
  score: number;
  label: FitLabel;
  why: string[];
  requirements: Requirement[];
  /** requirement explicitly stated and contradicted by the candidate's own information */
  notMet: string[];
  /** clash with a stated preference (location, arrangement, type, salary) */
  conflicts: string[];
  /** information that isn't available, so it can't be judged */
  unknowns: string[];
  breakdown: { label: string; points: number; max: number }[];
}

const ARR_LABEL: Record<WorkArrangement, string> = { REMOTE: "Remote", HYBRID: "Hybrid", ONSITE: "On-site", UNKNOWN: "Unknown" };
const TYPE_LABEL: Record<EmploymentType, string> = {
  FULL_TIME: "Full-time", PART_TIME: "Part-time", CONTRACT: "Contract", INTERNSHIP: "Internship", TEMPORARY: "Temporary", UNKNOWN: "Unknown",
};
export const arrangementLabel = (a: WorkArrangement) => ARR_LABEL[a];
export const employmentLabel = (t: EmploymentType) => TYPE_LABEL[t];

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

// ---------- description structure ----------

const REQUIRED_HEAD = /(requirements|qualifications|must[- ]have|what you('ll)? (need|bring)|you (have|bring)|about you|who you are|skills|experience)/i;
const PREFERRED_HEAD = /(nice[- ]to[- ]have|preferred|bonus|plus|desirable|good[- ]to[- ]have|extra credit)/i;
const RESP_HEAD = /(responsibilit|what you('ll)? do|the role|your impact|day[- ]to[- ]day|in this role)/i;
const PREFERRED_INLINE = /(nice to have|preferred|bonus|a plus|is a plus|desirable|good to have|ideally)/i;

type Section = "required" | "preferred" | "responsibilities" | "other";

export interface DescriptionAnalysis {
  lines: { text: string; section: Section }[];
  responsibilities: string[];
  requirementLines: string[];
}

export function analyzeDescription(text: string): DescriptionAnalysis {
  let section: Section = "other";
  const lines: DescriptionAnalysis["lines"] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const isBullet = /^[-•*·]\s/.test(line);
    // A heading is short, not a bullet, and names no skill itself ("Experience with React" is content, not a heading).
    const isHeading = !isBullet && line.length <= 80 && (/:$/.test(line) || line.split(" ").length <= 6) && !/[.!?]$/.test(line) && !findSkills(line).length;
    if (isHeading) {
      const next = PREFERRED_HEAD.test(line) ? "preferred" : RESP_HEAD.test(line) ? "responsibilities" : REQUIRED_HEAD.test(line) ? "required" : null;
      if (next) {
        section = next;
        continue;
      }
      // An unrecognised heading ("About the team:") ends the section; a short plain line ("Python, SQL") is content.
      if (/:$/.test(line) || line === line.toUpperCase()) {
        section = "other";
        continue;
      }
    }
    lines.push({ text: line.replace(/^[-•*·]\s*/, ""), section });
  }
  return {
    lines,
    responsibilities: lines.filter((l) => l.section === "responsibilities").map((l) => l.text).slice(0, 10),
    requirementLines: lines.filter((l) => l.section === "required" || l.section === "preferred").map((l) => l.text).slice(0, 14),
  };
}

const RANK: Record<Importance, number> = { required: 0, preferred: 1, mentioned: 2 };

export function extractRequirements(text: string, extraSkills: string[] = []): { skill: string; importance: Importance }[] {
  const found = new Map<string, Importance>();
  const custom = extraSkills.filter((s) => s.length > 1).map((s) => ({ name: s, re: new RegExp(`(?<![a-z0-9])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i") }));
  for (const { text: line, section } of analyzeDescription(text).lines) {
    const importance: Importance = PREFERRED_INLINE.test(line) || section === "preferred" ? "preferred" : section === "required" ? "required" : "mentioned";
    const skills = [...findSkills(line), ...custom.filter((c) => c.re.test(line)).map((c) => c.name)];
    for (const s of skills) {
      const prev = found.get(s);
      if (!prev || RANK[importance] < RANK[prev]) found.set(s, importance);
    }
  }
  return [...found.entries()].map(([skill, importance]) => ({ skill, importance })).sort((a, b) => RANK[a.importance] - RANK[b.importance] || a.skill.localeCompare(b.skill));
}

/** "3+ years of experience", "5-7 years experience" → 3 / 5. Ignores lines marked as nice-to-have. */
export function yearsAsked(text: string): number | null {
  const nums: number[] = [];
  for (const { text: line, section } of analyzeDescription(text).lines) {
    if (section === "preferred" || PREFERRED_INLINE.test(line)) continue;
    for (const m of line.matchAll(/(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs?)\b(.{0,60})/gi)) {
      if (/experience|exp\b|building|working|professional|industry/i.test(m[2]) || /experience/i.test(line)) nums.push(Number(m[1]));
    }
  }
  const valid = nums.filter((n) => n > 0 && n <= 25);
  return valid.length ? Math.min(...valid) : null;
}

// ---------- matching ----------

const STOP = new Set(["and", "or", "the", "of", "a", "an", "for", "to", "in", "at", "with", "i", "ii", "iii", "remote"]);
const tokens = (s: string) => titleKey(s).split(" ").filter((t) => t && !STOP.has(t));

export function titleRelevance(title: string, roles: string[]): number {
  const t = new Set(tokens(title));
  let best = 0;
  for (const role of roles) {
    const r = tokens(role);
    if (!r.length) continue;
    best = Math.max(best, r.filter((x) => t.has(x)).length / r.length);
  }
  return best;
}

export function matchJob(job: JobFacts, c: CandidateFacts, opts: { query?: string } = {}): MatchResult {
  const why: string[] = [];
  const notMet: string[] = [];
  const conflicts: string[] = [];
  const unknowns: string[] = [];
  const breakdown: MatchResult["breakdown"] = [];

  // Skills (45)
  const profile = new Map(c.profileSkills.map((s) => [normalizeKey(s), s]));
  const resume = new Set(c.resumeSkills.map(normalizeKey));
  const custom = c.profileSkills.filter((s) => !findSkills(s).length);
  const requirements: Requirement[] = extractRequirements(`${job.title}\n${job.descriptionText}`, custom).map((r) => {
    const k = normalizeKey(r.skill);
    return { ...r, evidence: profile.has(k) ? "profile" : resume.has(k) ? "resume" : null };
  });
  const weight = (r: Requirement) => (r.importance === "required" ? 2 : 1);
  let skillPts: number;
  if (requirements.length) {
    const total = requirements.reduce((n, r) => n + weight(r), 0);
    const have = requirements.filter((r) => r.evidence).reduce((n, r) => n + weight(r), 0);
    skillPts = Math.round((45 * have) / total);
    const shown = requirements.filter((r) => r.evidence).map((r) => r.skill);
    if (shown.length) why.push(`Uses ${list(shown.slice(0, 5))}${shown.length > 5 ? ` and ${shown.length - 5} more` : ""}, which your ${requirements.some((r) => r.evidence === "resume") ? "profile and resume show" : "profile lists"}.`);
  } else {
    skillPts = 20;
    unknowns.push("No specific skills were detected in the description, so skills weren't compared.");
  }
  breakdown.push({ label: "Skills", points: skillPts, max: 45 });

  // Title (25)
  const roles = uniq([...c.preferredRoles, ...(opts.query ? [opts.query] : [])]);
  let titlePts = 12;
  if (roles.length) {
    const rel = titleRelevance(job.title, roles);
    titlePts = Math.round(25 * rel);
    if (rel === 1) why.push(`The title matches what you're looking for.`);
  }
  breakdown.push({ label: "Role", points: titlePts, max: 25 });

  // Location & arrangement (15)
  let placePts = 15;
  if (job.workArrangement === "UNKNOWN") {
    placePts = 8;
    unknowns.push("Work arrangement (remote, hybrid or on-site) isn't stated.");
  } else if (c.workArrangements.length) {
    if (c.workArrangements.includes(job.workArrangement)) why.push(`${ARR_LABEL[job.workArrangement]}, as you prefer.`);
    else {
      placePts = 0;
      conflicts.push(`${ARR_LABEL[job.workArrangement]}; you prefer ${list(c.workArrangements.map((a) => ARR_LABEL[a].toLowerCase()))}.`);
    }
  }
  if (c.preferredLocations.length && placePts > 0) {
    const loc = placeKey(job.location);
    const hit = c.preferredLocations.find((p) => loc.includes(placeKey(p)));
    const remoteOk = job.workArrangement === "REMOTE" && (!/\(/.test(job.location ?? "") || /worldwide|anywhere/i.test(job.location ?? "") || !!hit);
    if (hit) why.push(`Located in ${hit}, one of your locations.`);
    else if (remoteOk) {
      /* remote with no country limit: fine */
    } else if (!job.location) {
      unknowns.push("Location isn't stated.");
    } else {
      placePts = Math.min(placePts, 4);
      conflicts.push(`${job.workArrangement === "REMOTE" ? "Remote, limited to" : "Based in"} ${job.location.replace(/^Remote \((.*)\)$/, "$1")}; your locations are ${list(c.preferredLocations)}.`);
    }
  }
  breakdown.push({ label: "Location", points: placePts, max: 15 });

  // Employment type (10)
  let typePts = 10;
  if (job.employmentType === "UNKNOWN") {
    typePts = 5;
    unknowns.push("Employment type isn't stated.");
  } else if (c.employmentTypes.length) {
    if (c.employmentTypes.includes(job.employmentType)) why.push(`${TYPE_LABEL[job.employmentType]}, as you want.`);
    else {
      typePts = 0;
      conflicts.push(`${TYPE_LABEL[job.employmentType]}; you're looking for ${list(c.employmentTypes.map((t) => TYPE_LABEL[t].toLowerCase()))}.`);
    }
  }
  breakdown.push({ label: "Type", points: typePts, max: 10 });

  // Experience (5)
  let expPts = 5;
  const asked = yearsAsked(job.descriptionText);
  if (asked == null) {
    expPts = 4;
  } else if (c.yearsExperience == null) {
    expPts = 3;
    unknowns.push(`Asks for ${asked}+ years of experience; add yours to your profile to compare.`);
  } else if (c.yearsExperience >= asked) {
    why.push(`Asks for ${asked}+ years of experience; you have ${fmtYears(c.yearsExperience)}.`);
  } else {
    expPts = 0;
    notMet.push(`Asks for ${asked}+ years of experience; your profile says ${fmtYears(c.yearsExperience)}.`);
  }
  breakdown.push({ label: "Experience", points: expPts, max: 5 });

  // Salary: shown, not scored (most listings don't publish pay)
  if (job.salaryMax == null && job.salaryMin == null && !job.salaryText) unknowns.push("Salary isn't published.");
  else if (c.minSalary && job.salaryMax != null && (!c.salaryCurrency || !job.salaryCurrency || c.salaryCurrency === job.salaryCurrency) && job.salaryMax < c.minSalary) {
    conflicts.push(`Pay tops out at ${job.salaryMax.toLocaleString()} ${job.salaryCurrency ?? ""}, below your minimum of ${c.minSalary.toLocaleString()}.`.replace(/\s+,/, ","));
  }

  if (job.descriptionIsSnippet) unknowns.push(`Only an excerpt of the description is available from ${job.sourceLabel}, so requirements may be incomplete.`);

  const score = skillPts + titlePts + placePts + typePts + expPts;
  const label: FitLabel = score >= 75 ? "Strong fit" : score >= 55 ? "Fit" : score >= 35 ? "Stretch" : "Low fit";
  return { score, label, why, requirements, notMet, conflicts, unknowns, breakdown };
}

const fmtYears = (y: number) => `${Number.isInteger(y) ? y : y.toFixed(1)} year${y === 1 ? "" : "s"}`;
