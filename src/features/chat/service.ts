import "server-only";
import { get, nowIso, run } from "@/lib/db";
import { mapLimit } from "@/lib/http";
import { normalizeKey } from "@/lib/text";
import { log } from "@/lib/log";
import { getApplicationForJob, markApplied } from "../applications/service";
import { CATEGORY_LABEL, effectiveStatus, STATUS_LABEL } from "../contacts/rank";
import { addManualContact, contactsForJob, discoverContacts, getContactForUser, recordPostingEmails } from "../contacts/service";
import { classifyEmail, extractEmails } from "../contacts/rank";
import { deobfuscateEmails } from "../jobs/sources/hn";
import { getCompany, getJobForUser, listJobsByIds } from "../jobs/repo";
import { searchJobs, SearchParamsSchema, SOURCE_LABEL } from "../jobs/search";
import { SUGGESTED_BOARDS } from "../jobs/suggested-boards";
import { listBoards, registerBoardsFromUrl, syncHackerNews } from "../jobs/sync";
import type { JobRow } from "../jobs/types";
import { extractRequirements, placeMatches, type MatchResult } from "../matching/match";
import { findSkills } from "../matching/skills";
import { buildPitchEmail, pickCompanyLine, resumeEvidence, type OutreachFacts } from "../outreach/draft";
import { markDraftSent } from "../outreach/service";
import { activeResume, getProfile, saveProfile } from "../profile/repo";
import { vacanciesFor } from "../radar/service";
import type { Vacancy } from "../radar/signals";

export interface ChatJob {
  jobId: number;
  title: string;
  company: string;
  location: string | null;
  postedAt: string | null;
  source: string;
  applyUrl: string;
  listingUrl: string;
  /** reason: one short line, JobReach-style. missing: required skills the candidate's information doesn't show (to check first). */
  fit: { label: string; score: number; matched: string[]; reason: string; missing: string[] };
  /** null: hiring now, but no public email found yet. */
  contact: ChatContact | null;
  /** Is this a real, current vacancy? From the employer's own posting date and JobReach's sightings of their board. */
  vacancy: Vacancy;
  draft: { subject: string; body: string };
  facts: OutreachFacts;
  sentAt: string | null;
}

export interface ChatContact { id: number; email: string; kind: string; status: string; evidenceUrl: string | null; evidenceText: string | null }

export interface ChatResult {
  /** The role searched, cleaned of filler ("search job roles for data analyst" → "data analyst"). */
  role: string;
  skills: string[];
  years: number | null;
  jobs: ChatJob[];
  /** Matches not shown (past the list limits). */
  more: number;
  notices: string[];
}

/** "5+ years", "over 6 years of experience" → the largest stated number (≤ 40). null when the resume doesn't say. */
export function yearsFromResume(text: string): number | null {
  const ns = [...text.matchAll(/(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)\b/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n <= 40);
  return ns.length ? Math.max(...ns) : null;
}

const FILLER = /\b(live|search|searching|find|finding|show|get|me|my|i|im|am|want|need|looking|look|for|a|an|any|some|new|latest|open|openings?|jobs?|roles?|positions?|vacanc(y|ies)|hiring|opportunit(y|ies)|in|at|as|please)\b/gi;

/** "live search job roles for data analyst role" → "data analyst". Falls back to the input if nothing is left. */
export function cleanRole(role: string): string {
  const left = role.replace(FILLER, " ").replace(/\s+/g, " ").trim();
  return left.length >= 2 ? left : role.trim();
}

const SENIORITY = new Set(["senior", "junior", "lead", "staff", "principal", "sr", "jr", "mid", "and", "of", "the"]);
const roleKey = (s: string) =>
  normalizeKey(s).replace(/\b(front|back|full) (end|stack)\b/g, "$1$2").replace(/\b(developers?|devs?|engineering|engineers)\b/g, "engineer");

/**
 * Is this job the role the candidate asked for? Every word of the role except seniority ("frontend" and "engineer",
 * with developer = engineer) must appear in the title, or for HN posts in the header line, which lists every role in the post.
 */
export function roleFits(role: string, job: Pick<JobRow, "title" | "source" | "description_text">): boolean {
  const words = roleKey(role).split(" ").filter((w) => w.length > 1 && !SENIORITY.has(w));
  const where = roleKey(`${job.title} ${job.source === "hn" ? job.description_text.split("\n")[0] : ""}`);
  return words.every((w) => where.split(" ").some((t) => t.startsWith(w)));
}

const TITLE_WORDS = /\b(engineer|developer|designer|manager|scientist|analyst|architect|consultant|specialist|lead|researcher|marketer|writer)\b/i;

/** The candidate's own title from the top of their resume ("Frontend Engineer · Bengaluru" → "Frontend Engineer"). */
export function headlineFromResume(text: string): string | null {
  for (const line of text.split("\n").slice(0, 6)) {
    const part = line.split(/[·|•,–]| - /).map((p) => p.trim()).find((p) => p.length >= 4 && p.length <= 50 && TITLE_WORDS.test(p) && !/@|\d/.test(p));
    if (part) return part;
  }
  return null;
}

const INDIAN_CITY = /\b(bengaluru|bangalore|mumbai|delhi|pune|hyderabad|chennai|gurgaon|gurugram|noida|kolkata|ahmedabad|jaipur|kochi|chandigarh)\b/i;
const REGION = /\b(us|usa|u\.s\.?|united states|americas?|north america|canada|uk|united kingdom|eu|europe|emea|latam|apac|cet|est|pst|et|pt|germany|france|netherlands|spain|australia|singapore|japan|brazil|mexico)\b/i;

/**
 * Remote jobs often say who they can hire ("REMOTE (US only)"). With places given, keep a remote job when it's open
 * worldwide, names no region, or names one of the candidate's places (an Indian city counts as India).
 */
export function remoteOpenTo(location: string | null, places: string[], strict = false): boolean {
  const loc = location ?? "";
  if (!places.length || /worldwide|anywhere|global/i.test(loc)) return true;
  const country = countryOf(places);
  if (placeMatches(loc, country ? [...places, country] : places)) return true;
  // strict: the candidate asked for a city, not remote; only remote jobs that name their country (or worldwide) count.
  return !strict && !REGION.test(loc);
}

/** The country of the candidate's places, for providers that filter by it. ponytail: India only; add a city→country table for more. */
export function countryOf(places: string[]): string | null {
  return places.some((p) => INDIAN_CITY.test(p) || /\bindia\b/i.test(p)) ? "India" : null;
}

/** What the candidate typed for "where" → profile preferences. */
export function parsePlace(where: string): { anywhere: boolean; remote: boolean; places: string[] } {
  const w = where.trim();
  if (!w || /^(any|anywhere)\b/i.test(w)) return { anywhere: true, remote: true, places: [] };
  const remote = /\bremote\b/i.test(w);
  const places = w.split(/,|\bor\b|\/|&/i).map((p) => p.replace(/\bremote\b/i, "").trim()).filter((p) => p.length > 1);
  return { anywhere: false, remote: remote || !places.length, places };
}

/** Saves what the candidate told the chat (role, place, consent to use the resume) into their profile. */
function rememberAnswers(userId: number, role: string, where: string) {
  const p = getProfile(userId);
  const { anywhere, remote, places } = parsePlace(where);
  const resume = activeResume(userId);
  const resumeYears = resume?.extracted_text ? yearsFromResume(resume.extracted_text) : null;
  saveProfile(userId, {
    ...p,
    preferredRoles: [role, ...p.preferredRoles.filter((r) => r.toLowerCase() !== role.toLowerCase())].slice(0, 5),
    preferredLocations: places,
    workArrangements: !anywhere && remote && !places.length ? ["REMOTE"] : [],
    yearsExperience: p.yearsExperience ?? resumeYears,
    headline: p.headline ?? (resume?.extracted_text ? headlineFromResume(resume.extracted_text) : null),
    // The chat asks for the resume to match jobs and write the emails: that is the consent for both uses.
    useResumeForMatching: true,
    useResumeForOutreach: true,
  });
}

async function ensureSources(notices: string[]) {
  if (!listBoards().length) {
    await mapLimit(SUGGESTED_BOARDS, 4, (url) => registerBoardsFromUrl(url));
  }
  const hn = await syncHackerNews();
  if (!hn.ok) notices.push(hn.message);
  if (hn.message !== "cached") {
    for (const job of listJobsByIds(hn.ids, 0)) {
      const company = getCompany(job.company_id);
      if (company && /@/.test(job.description_text)) recordPostingEmails(job, company);
    }
  }
}

/** Company pages are re-read at most weekly per company; the outcome is kept in the job's contacts either way. */
async function lookForContacts(userId: number, jobs: JobRow[]) {
  const due = jobs.filter((j) => {
    const company = getCompany(j.company_id);
    if (!company?.domain) return false;
    const seen = get<{ fetched_at: string }>("SELECT fetched_at FROM search_cache WHERE cache_key = ?", `contacts:${company.id}`);
    return !seen || Date.now() - Date.parse(seen.fetched_at) > 7 * 86_400_000;
  });
  const work = mapLimit(due, 4, async (j) => {
    try {
      await discoverContacts(userId, j.id);
      run(
        "INSERT INTO search_cache (cache_key, job_ids, fetched_at) VALUES (?, '[]', ?) ON CONFLICT (cache_key) DO UPDATE SET fetched_at = excluded.fetched_at",
        `contacts:${j.company_id}`, nowIso(),
      );
    } catch (e) {
      log.warn("chat_contact_lookup_failed", { reason: (e as Error).message });
    }
  });
  await Promise.race([work, new Promise((r) => setTimeout(r, 15_000))]);
}

function bestEmailContact(userId: number, job: JobRow): ChatContact | null {
  const ranked = contactsForJob(userId, job).filter((r) => r.contact.email && effectiveStatus(r.contact) !== "UNAVAILABLE");
  const top = ranked[0];
  if (!top) return null;
  const ev = top.evidence_rows[0];
  return {
    id: top.contact.id,
    email: top.contact.email!,
    kind: CATEGORY_LABEL[top.contact.category],
    status: STATUS_LABEL[effectiveStatus(top.contact)],
    evidenceUrl: ev?.source_url && /^https?:/.test(ev.source_url) ? ev.source_url : null,
    evidenceText: ev?.description ?? null,
  };
}

export function pitchFacts(userId: number, job: JobRow, contactId: number | null): OutreachFacts {
  const profile = getProfile(userId);
  const resume = profile.useResumeForOutreach ? activeResume(userId) : undefined;
  const resumeSkills = resume?.extracted_text ? findSkills(resume.extracted_text) : [];
  const skills = [...new Set([...profile.skills, ...resumeSkills])];
  const requirementSkills = extractRequirements(`${job.title}\n${job.description_text}`, skills).map((r) => r.skill);
  const mine = new Set(skills.map((s) => s.toLowerCase()));
  const matched = requirementSkills.filter((s) => mine.has(s.toLowerCase()));
  const contact = contactId ? getContactForUser(userId, contactId) : undefined;
  return {
    candidate: { name: profile.name, email: profile.email, headline: profile.headline, yearsExperience: profile.yearsExperience, linkedinUrl: profile.linkedinUrl, skills },
    job: { title: job.title, company: job.company_name, listingUrl: job.listing_url, requirementSkills },
    application: null,
    contact: contact ? { name: contact.name, title: contact.title, category: contact.category } : null,
    isFollowUp: false,
    pitch: {
      companyLine: pickCompanyLine(job.description_text, job.company_name),
      evidence: resume?.extracted_text ? resumeEvidence(resume.extracted_text, matched) : [],
      seenOn: job.source === "hn" ? "Hacker News" : null,
    },
  };
}

const andList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** One short line on why this job, from the deterministic match. */
export function reasonLine(m: MatchResult): string {
  const shown = m.requirements.filter((r) => r.evidence).map((r) => r.skill);
  if (shown.length) return `${andList(shown.slice(0, 2))}, like your resume.`;
  if (m.why.length) return m.why[0];
  return "Close to what you asked for.";
}

function toChatJob(userId: number, job: JobRow, match: MatchResult, contact: ChatContact | null, vacancy: Vacancy): ChatJob {
  const facts = pitchFacts(userId, job, contact?.id ?? null);
  const app = getApplicationForJob(userId, job.id);
  const sent = app ? get<{ occurred_at: string }>("SELECT occurred_at FROM outreach_events WHERE application_id = ? AND event = 'SENT' ORDER BY occurred_at DESC", app.id) : undefined;
  return {
    jobId: job.id,
    title: job.title,
    company: job.company_name,
    location: job.location,
    postedAt: job.posted_at ?? job.source_updated_at,
    source: SOURCE_LABEL[job.source],
    applyUrl: job.apply_url,
    listingUrl: job.listing_url,
    fit: {
      label: match.label,
      score: match.score,
      matched: match.requirements.filter((r) => r.evidence).map((r) => r.skill).slice(0, 5),
      reason: reasonLine(match),
      missing: match.requirements.filter((r) => r.importance === "required" && !r.evidence).map((r) => r.skill).slice(0, 3),
    },
    contact,
    vacancy,
    draft: buildPitchEmail(facts),
    facts,
    sentAt: sent?.occurred_at ?? null,
  };
}

/**
 * The chat's search: active jobs for the role. Ones with a published hiring email come first, each with a ready note;
 * then live jobs with no public email yet (the candidate can apply on the company's site, or add an email from a hiring post).
 */
export async function findJobsForChat(userId: number, rawRole: string, where: string): Promise<ChatResult> {
  const notices: string[] = [];
  const role = cleanRole(rawRole);
  rememberAnswers(userId, role, where);
  await ensureSources(notices);

  const { anywhere, remote, places } = parsePlace(where);
  const country = anywhere ? null : countryOf(places);
  const result = await searchJobs(userId, SearchParamsSchema.parse({ q: role, verifiedOnly: "1", country: country ?? "" }), 500);
  notices.push(...result.notices);
  // A city also brings remote jobs open to its country: few roles list Pune itself, many remote ones hire from India.
  const near = (job: JobRow) =>
    anywhere || placeMatches(job.location, places) || (job.work_arrangement === "REMOTE" && (remote ? remoteOpenTo(job.location, places) : remoteOpenTo(job.location, places, true)));
  const cards = result.cards.filter(({ job }) => roleFits(role, job) && near(job));
  if (!remote && !anywhere && country && cards.some(({ job }) => job.work_arrangement === "REMOTE")) notices.push(`Includes remote roles open to people in ${country}.`);

  await lookForContacts(userId, cards.filter((c) => !bestEmailContact(userId, c.job)).slice(0, 6).map((c) => c.job));

  // Real-vacancy check: stale listings (60+ days, reposted, talent pools) are set aside; fresher ones go first.
  const vac = vacanciesFor(cards.map((c) => c.job));
  const RANK = { fresh: 0, active: 1, unknown: 2, aging: 3, stale: 4 } as const;
  const live = cards.filter((c) => vac.get(c.job.id)!.verdict !== "stale").sort((a, b) => RANK[vac.get(a.job.id)!.verdict] - RANK[vac.get(b.job.id)!.verdict]);
  const hidden = cards.length - live.length;
  if (hidden) notices.push(`Set aside ${hidden} listing${hidden === 1 ? "" : "s"} that look${hidden === 1 ? "s" : ""} stale: open 90+ days or a standing talent pool.`);

  const withEmail: ChatJob[] = [];
  const open: ChatJob[] = [];
  let more = 0;
  const seen = new Set<string>();
  for (const { job, match } of live) {
    const key = normalizeKey(`${job.company_name} ${job.title}`);
    if (seen.has(key)) continue; // the same role listed twice (two locations, two sources)
    seen.add(key);
    const contact = bestEmailContact(userId, job);
    const list = contact ? withEmail : open;
    if (list.length >= 12) more++;
    else list.push(toChatJob(userId, job, match, contact, vac.get(job.id)!));
  }

  const profile = getProfile(userId);
  const resume = activeResume(userId);
  return {
    skills: resume?.extracted_text ? findSkills(resume.extracted_text) : profile.skills,
    years: profile.yearsExperience,
    role,
    jobs: [...withEmail, ...open],
    more,
    notices,
  };
}

/**
 * The candidate read a public hiring post themselves (on LinkedIn, X, a company page...) and pasted its text or the email.
 * JobReach never opens the post: it only reads the text it was given. The email is saved as "added by you", unverified
 * apart from a domain mail check, with the post link as evidence when one was given.
 */
export async function addEmailFromPost(userId: number, jobId: number, pasted: string, link: string | null) {
  const job = getJobForUser(jobId, userId);
  if (!job) return { ok: false as const, message: "Job not found." };
  const found = extractEmails(deobfuscateEmails(pasted));
  if (!found.length) return { ok: false as const, message: "I don't see an email in that text. Paste the part of the post with the address." };
  const pick = found.find((f) => classifyEmail(f.email, "JOB_POSTING"));
  if (!pick) return { ok: false as const, message: `${found[0].email} isn't a hiring inbox (support, privacy and the like). Look for the address the post says to write to.` };
  const res = await addManualContact(userId, jobId, {
    name: null, title: null, email: pick.email, profileUrl: null,
    sourceUrl: link ?? `pasted:job-${jobId}`,
    category: classifyEmail(pick.email, "JOB_POSTING")!,
  });
  if (!res.ok) return { ok: false as const, message: res.message };
  const contact = bestEmailContact(userId, job);
  if (!contact) return { ok: false as const, message: "Saved, but that address is marked unavailable." };
  const facts = pitchFacts(userId, job, contact.id);
  return { ok: true as const, message: res.message, contact, facts, draft: buildPitchEmail(facts) };
}

/** The candidate says they sent the email themselves. Tracks the job as applied and records the message. */
export function recordChatEmailSent(userId: number, jobId: number, contactId: number, subject: string, body: string) {
  const job = getJobForUser(jobId, userId);
  if (!job || !getContactForUser(userId, contactId)) return { ok: false, message: "Job or contact not found." };
  const { app } = markApplied(userId, jobId, { source: "Emailed the person hiring" });
  const now = nowIso();
  const draftId = run(
    "INSERT INTO outreach_drafts (user_id, application_id, contact_id, channel, subject, body, generated_by, created_at, updated_at) VALUES (?,?,?,'EMAIL',?,?,'TEMPLATE',?,?)",
    userId, app.id, contactId, subject, body, now, now,
  ).lastId;
  return markDraftSent(userId, draftId, true);
}
