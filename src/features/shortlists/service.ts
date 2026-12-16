import "server-only";
import crypto from "node:crypto";
import { all, get, nowIso, run, tx } from "@/lib/db";
import { matchJob } from "../matching/match";
import { resumeEvidence } from "../outreach/draft";
import { activeResume, candidateFacts } from "../profile/repo";
import { candidatePool, jobFacts, shortlistMatches, vacanciesFor } from "../radar/service";
import type { JobRow } from "../jobs/types";
import { anonHeadline, displayCompany, feeFor, LABELS, redact } from "./anon";

// The loop from hiring signal to fee. Each step is taken by the side it belongs to:
//   JobReach team builds a shortlist and sends the link → the company asks for an intro → the candidate accepts →
//   the team introduces them, tracks the interview, and records the hire and salary → 10% fee, 90-day refund window.

export type Stage = "SHORTLISTED" | "INTRO_REQUESTED" | "ACCEPTED" | "DECLINED" | "INTERVIEWING" | "HIRED" | "CLOSED";
const token = () => crypto.randomBytes(18).toString("base64url");


const jobById = (id: number) => get<JobRow>("SELECT * FROM jobs WHERE id = ?", id);

export function createShortlist(teamUserId: number, jobId: number): { ok: true; token: string } | { ok: false; message: string } {
  const existing = get<{ token: string }>("SELECT token FROM shortlists WHERE job_id = ?", jobId);
  if (existing) return { ok: true, token: existing.token };
  const job = jobById(jobId);
  if (!job || job.status !== "OPEN" || job.job_source_id == null) return { ok: false, message: "That role isn't open on the company's board any more." };
  if (vacanciesFor([job]).get(job.id)?.verdict === "stale") return { ok: false, message: "That listing looks stale. Pick a role the company opened recently." };
  const top = shortlistMatches(job, candidatePool()).slice(0, LABELS.length);
  if (!top.length) return { ok: false, message: "No opted-in candidate is a good enough fit for this role yet." };
  const t = token();
  tx(() => {
    const { lastId } = run("INSERT INTO shortlists (token, job_id, created_by_user_id, created_at) VALUES (?, ?, ?, ?)", t, jobId, teamUserId, nowIso());
    top.forEach((c, i) =>
      run("INSERT INTO shortlist_candidates (shortlist_id, user_id, label, token, score, updated_at) VALUES (?, ?, ?, ?, ?, ?)", lastId, c.userId, LABELS[i], token(), c.match.score, nowIso()),
    );
  });
  return { ok: true, token: t };
}

/** The anonymised card a company sees: built from the candidate's current profile and resume. */
export interface Card { label: string; headline: string | null; years: number | null; places: string[]; score: number; fit: string; shown: string[]; notShown: string[]; evidence: { skill: string; line: string }[] }

function cardFor(userId: number, label: string, job: JobRow): Card {
  const { facts, profile } = candidateFacts(userId);
  const m = matchJob(jobFacts(job), facts);
  const shown = m.requirements.filter((r) => r.evidence).map((r) => r.skill);
  const resume = profile.useResumeForMatching ? activeResume(userId)?.extracted_text : null;
  return {
    label,
    headline: anonHeadline(profile.headline, profile.name),
    years: profile.yearsExperience,
    places: profile.preferredLocations.slice(0, 3),
    score: m.score,
    fit: m.label,
    shown: shown.slice(0, 6),
    notShown: m.requirements.filter((r) => r.importance === "required" && !r.evidence).map((r) => r.skill).slice(0, 3),
    evidence: resume ? resumeEvidence(resume, shown).map((e) => ({ skill: e.skill, line: redact(e.line, profile.name) })) : [],
  };
}

interface EntryRow { id: number; shortlist_id: number; user_id: number; label: string; token: string; score: number; stage: Stage; salary: number | null; currency: string | null; hired_at: string | null; updated_at: string }
interface ShortlistRow { id: number; token: string; job_id: number; created_at: string; sent_at: string | null; viewed_at: string | null }

const stillOpen = (userId: number) => !!get("SELECT 1 FROM candidate_profiles WHERE user_id = ? AND open_to_shortlists = 1", userId);

/** The company's view, by private link. No login; nothing identifying. Opening it is recorded once. */
export function companyView(t: string) {
  const s = get<ShortlistRow>("SELECT * FROM shortlists WHERE token = ?", t);
  if (!s) return null;
  const job = jobById(s.job_id)!;
  if (!s.viewed_at) run("UPDATE shortlists SET viewed_at = ? WHERE id = ?", nowIso(), s.id);
  const entries = all<EntryRow>("SELECT * FROM shortlist_candidates WHERE shortlist_id = ? ORDER BY label", s.id)
    // a candidate who withdrew their opt-in drops off unless they already agreed to an intro
    .filter((e) => stillOpen(e.user_id) || ["ACCEPTED", "INTERVIEWING", "HIRED"].includes(e.stage));
  return {
    job: { title: job.title, company: displayCompany(job.company_name), url: job.listing_url, open: job.status === "OPEN" },
    candidates: entries.map((e) => ({ id: e.id, stage: e.stage, card: cardFor(e.user_id, e.label, job) })),
  };
}

export function requestIntro(t: string, entryId: number): boolean {
  return run(
    "UPDATE shortlist_candidates SET stage = 'INTRO_REQUESTED', updated_at = ? WHERE id = ? AND stage = 'SHORTLISTED' AND shortlist_id = (SELECT id FROM shortlists WHERE token = ?)",
    nowIso(), entryId, t,
  ).changes === 1;
}

/** The candidate's view, by private link (in production it arrives by email or in their JobReach chat). */
export function candidateView(t: string) {
  const e = get<EntryRow>("SELECT * FROM shortlist_candidates WHERE token = ?", t);
  if (!e) return null;
  const s = get<ShortlistRow>("SELECT * FROM shortlists WHERE id = ?", e.shortlist_id)!;
  const job = jobById(s.job_id)!;
  return { stage: e.stage, job: { title: job.title, company: displayCompany(job.company_name), url: job.listing_url, location: job.location }, card: cardFor(e.user_id, e.label, job) };
}

export function respond(t: string, accept: boolean): boolean {
  return run("UPDATE shortlist_candidates SET stage = ?, updated_at = ? WHERE token = ? AND stage = 'INTRO_REQUESTED'", accept ? "ACCEPTED" : "DECLINED", nowIso(), t).changes === 1;
}

/** Intro requests waiting on this candidate, for their chat. */
export function requestsFor(userId: number) {
  return all<{ token: string; title: string; company: string }>(
    `SELECT c.token, j.title, j.company_name AS company FROM shortlist_candidates c JOIN shortlists s ON s.id = c.shortlist_id JOIN jobs j ON j.id = s.job_id
     WHERE c.user_id = ? AND c.stage = 'INTRO_REQUESTED' ORDER BY c.updated_at DESC`,
    userId,
  ).map((r) => ({ ...r, company: displayCompany(r.company) }));
}

// ---------- the JobReach team's pipeline ----------

function companyContact(companyId: number | null) {
  if (companyId == null) return null;
  return get<{ email: string }>(
    `SELECT email FROM hiring_contacts WHERE company_id = ? AND owner_user_id IS NULL AND email IS NOT NULL AND verification_status <> 'UNAVAILABLE'
     ORDER BY verification_status = 'VERIFIED_PUBLIC_SOURCE' DESC LIMIT 1`,
    companyId,
  )?.email ?? null;
}

function shortlistEmail(company: string, title: string, n: number, link: string) {
  return {
    subject: `${n} candidate${n === 1 ? "" : "s"} for your ${title} role`,
    body: [
      `Hi ${company} team,`,
      "",
      `I saw you opened a ${title} role. JobReach matched ${n === 1 ? "one person" : `${n} people`} who fit it, and each has agreed to be put forward anonymously:`,
      "",
      link,
      "",
      "Each profile shows the skills your posting asks for and the resume lines that prove them. If one looks right, click \"Request intro\". They'll confirm, and I'll introduce you both.",
      "",
      "You pay only if you hire: 10% of first-year base salary, fully refunded if they leave within 90 days.",
    ].join("\n"),
  };
}

function introEmail(company: string, title: string, candidate: { name: string; email: string; headline: string | null }) {
  return {
    subject: `Intro: ${candidate.name} for ${title} at ${company}`,
    body: [
      `Hi ${company} team, meet ${candidate.name}${candidate.headline ? `, ${candidate.headline}` : ""} (${candidate.email}).`,
      "",
      `You asked to meet them for the ${title} role, and they're keen to talk. Their resume is attached.`,
      "",
      "I'll leave you two to find a time. Let me know how it goes.",
    ].join("\n"),
  };
}

export function pipeline(origin: string, now = Date.now()) {
  const lists = all<ShortlistRow>("SELECT * FROM shortlists ORDER BY created_at DESC");
  return lists.map((s) => {
    const job = jobById(s.job_id)!;
    const entries = all<EntryRow & { name: string; email: string; headline: string | null; is_sample: number }>(
      `SELECT c.*, u.name, u.email, u.is_sample, p.headline FROM shortlist_candidates c JOIN users u ON u.id = c.user_id
       LEFT JOIN candidate_profiles p ON p.user_id = c.user_id WHERE c.shortlist_id = ? ORDER BY c.label`,
      s.id,
    );
    const link = `${origin}/s/${s.token}`;
    return {
      id: s.id,
      link,
      createdAt: s.created_at,
      sentAt: s.sent_at,
      viewedAt: s.viewed_at,
      job: { title: job.title, company: displayCompany(job.company_name), url: job.listing_url, open: job.status === "OPEN" },
      contact: companyContact(job.company_id),
      email: shortlistEmail(displayCompany(job.company_name), job.title, entries.length, link),
      entries: entries.map((e) => ({
        id: e.id,
        label: e.label,
        name: e.name,
        sample: e.is_sample === 1,
        score: e.score,
        stage: e.stage,
        updatedAt: e.updated_at,
        candidateLink: `${origin}/i/${e.token}`,
        salary: e.salary,
        currency: e.currency,
        fee: feeFor(e.salary, e.hired_at, now),
        intro: ["ACCEPTED", "INTERVIEWING", "HIRED"].includes(e.stage) ? introEmail(displayCompany(job.company_name), job.title, e) : null,
      })),
    };
  });
}

export const markSent = (shortlistId: number) => run("UPDATE shortlists SET sent_at = COALESCE(sent_at, ?) WHERE id = ?", nowIso(), shortlistId).changes === 1;

/**
 * Steps the team may take. The company's request and the candidate's consent are theirs alone, so the team can't
 * skip them: only ACCEPTED → INTERVIEWING → HIRED, or close an open entry.
 */
export function advance(entryId: number, to: "INTERVIEWING" | "HIRED" | "CLOSED", salary: number | null, currency: string | null): { ok: boolean; message: string } {
  const e = get<EntryRow>("SELECT * FROM shortlist_candidates WHERE id = ?", entryId);
  if (!e) return { ok: false, message: "Not found." };
  const allowed: Record<typeof to, Stage[]> = {
    INTERVIEWING: ["ACCEPTED"],
    HIRED: ["INTERVIEWING"],
    CLOSED: ["SHORTLISTED", "INTRO_REQUESTED", "ACCEPTED", "INTERVIEWING"],
  };
  if (!allowed[to].includes(e.stage)) return { ok: false, message: `Can't move from ${e.stage.toLowerCase().replace("_", " ")} to ${to.toLowerCase()}.` };
  if (to === "HIRED" && !salary) return { ok: false, message: "Enter the first-year base salary from the offer." };
  run(
    "UPDATE shortlist_candidates SET stage = ?, salary = COALESCE(?, salary), currency = COALESCE(?, currency), hired_at = CASE WHEN ? = 'HIRED' THEN ? ELSE hired_at END, updated_at = ? WHERE id = ?",
    to, salary, currency, to, nowIso(), nowIso(), entryId,
  );
  return { ok: true, message: "Updated." };
}
