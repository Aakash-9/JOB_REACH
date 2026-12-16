import "server-only";
import dns from "node:dns/promises";
import { all, get, nowIso, run, tx } from "@/lib/db";
import { fetchPublicPage, ProviderError, robotsAllows } from "@/lib/http";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { truncate } from "@/lib/text";
import { employerDomainFromUrl, getCompany, getJobForUser, type CompanyRow } from "../jobs/repo";
import { SOURCE_LABEL } from "../jobs/search";
import type { JobRow } from "../jobs/types";
import {
  classifyEmail,
  CONTACT_CATEGORIES,
  contactDedupeKey,
  emailMatchesDomain,
  extractEmails,
  parseProfileResult,
  rankContacts,
  RECRUITING_TITLE,
  type ContactCategory,
  type ContactRow,
  type ProfileCandidate,
  type VerificationStatus,
} from "./rank";
import { getContactSearchProvider } from "./search-providers";

export interface DiscoveryStep {
  label: string;
  outcome: string;
  ok: boolean;
}

export interface DiscoveryReport {
  steps: DiscoveryStep[];
  candidates: (ProfileCandidate & { category: ContactCategory })[];
}

const EMPLOYER_SOURCES = new Set(["greenhouse", "lever", "ashby", "manual", "hn"]);

interface UpsertContact {
  companyId: number;
  jobId: number | null;
  ownerUserId: number | null;
  name: string | null;
  title: string | null;
  category: ContactCategory;
  email: string | null;
  profileUrl: string | null;
  companyUrl: string | null;
  status: VerificationStatus;
  evidence: { type: "JOB_POSTING" | "COMPANY_PAGE" | "SEARCH_RESULT" | "USER_PROVIDED"; url: string; description: string; excerpt: string | null };
}

/** Insert or refresh a contact (deduplicated per company + owner) and attach evidence. Returns the contact id. */
export function upsertContact(c: UpsertContact): number {
  const key = contactDedupeKey({ email: c.email, profile_url: c.profileUrl, name: c.name });
  const now = nowIso();
  return tx(() => {
    const existing = get<ContactRow>(
      "SELECT * FROM hiring_contacts WHERE company_id = ? AND IFNULL(owner_user_id, 0) = ? AND dedupe_key = ?",
      c.companyId, c.ownerUserId ?? 0, key,
    );
    let id: number;
    if (existing) {
      id = existing.id;
      const order = CONTACT_CATEGORIES as readonly string[];
      const category = order.indexOf(c.category) < order.indexOf(existing.category) ? c.category : existing.category;
      run(
        `UPDATE hiring_contacts SET last_checked_at = ?, verification_status = ?, job_id = COALESCE(job_id, ?),
           name = COALESCE(?, name), title = COALESCE(?, title), category = ? WHERE id = ?`,
        now, c.status, c.jobId, c.name, c.title, category, id,
      );
    } else {
      id = run(
        `INSERT INTO hiring_contacts (company_id, job_id, owner_user_id, name, title, category, email, profile_url, company_url,
           verification_status, dedupe_key, discovered_at, last_checked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        c.companyId, c.jobId, c.ownerUserId, c.name, c.title, c.category, c.email, c.profileUrl, c.companyUrl, c.status, key, now, now,
      ).lastId;
    }
    run(
      `INSERT INTO contact_evidence (contact_id, source_type, source_url, description, excerpt, observed_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT (contact_id, source_url) DO UPDATE SET observed_at = excluded.observed_at, excerpt = excluded.excerpt`,
      id, c.evidence.type, c.evidence.url, c.evidence.description, c.evidence.excerpt, now,
    );
    return id;
  });
}

/**
 * Stores the recruiting emails published inside a job posting as contacts, with the posting as evidence.
 * Verified only when the employer published it (its own board, or an HN post from an address on its own domain).
 */
export function recordPostingEmails(job: JobRow, company: CompanyRow): number {
  let hits = 0;
  for (const { email, context } of extractEmails(job.description_text)) {
    const category = classifyEmail(email, "JOB_POSTING");
    if (!category) continue;
    const employerPublished = EMPLOYER_SOURCES.has(job.source) && (company.domain ? emailMatchesDomain(email, company.domain) : job.source !== "hn");
    upsertContact({
      companyId: company.id, jobId: job.id, ownerUserId: job.created_by_user_id, name: null, title: null, category, email,
      profileUrl: null, companyUrl: company.domain ? `https://${company.domain}` : null,
      status: employerPublished ? "VERIFIED_PUBLIC_SOURCE" : "UNVERIFIED",
      evidence: {
        type: "JOB_POSTING", url: job.listing_url, excerpt: truncate(context, 240),
        description: employerPublished ? `Published in this job posting (${SOURCE_LABEL[job.source]})` : `Written in the listing on ${SOURCE_LABEL[job.source]}`,
      },
    });
    hits++;
  }
  return hits;
}

/**
 * Finds hiring contacts for one job, from public sources only, and records what was checked.
 * Order: the posting itself → the company's own careers/contact pages → (optional) web search for public recruiter profiles.
 * Nothing is guessed: no pattern-generated emails, no LLM.
 */
export async function discoverContacts(userId: number, jobId: number): Promise<DiscoveryReport> {
  const steps: DiscoveryStep[] = [];
  const candidates: DiscoveryReport["candidates"] = [];
  const job = getJobForUser(jobId, userId);
  if (!job) return { steps: [{ label: "Job", outcome: "Job not found.", ok: false }], candidates };
  let company = getCompany(job.company_id);
  if (!company) {
    steps.push({ label: "Company", outcome: "The listing doesn't name the employer, so there is no one to look up.", ok: false });
    return { steps, candidates };
  }
  if (!company.domain) {
    const d = employerDomainFromUrl(job.apply_url) ?? employerDomainFromUrl(job.listing_url);
    if (d) {
      run("UPDATE companies SET domain = ?, domain_source = ? WHERE id = ? AND domain IS NULL", d, "apply URL", company.id);
      company = getCompany(company.id)!;
    }
  }
  steps.push({
    label: "Official domain",
    outcome: company.domain ? `${company.domain} (source: ${company.domain_source ?? "records"})` : "Unknown. Add the company website below to search its careers pages.",
    ok: !!company.domain,
  });

  // 1. The job posting
  const postingHits = recordPostingEmails(job, company);
  steps.push({
    label: "Job posting",
    outcome: postingHits ? `${postingHits} recruiting email${postingHits > 1 ? "s" : ""} published in the posting.` : `No recruiting email in the posting${job.description_is_snippet ? " (only an excerpt is available)" : ""}.`,
    ok: postingHits > 0,
  });

  // 2. Company's own pages
  if (company.domain) {
    const pages = [`https://${company.domain}/careers`, `https://${company.domain}/jobs`, `https://${company.domain}/contact`, `https://${company.domain}/`];
    const read: string[] = [];
    const found = new Set<string>();
    let blockedByRobots = 0;
    for (const page of pages) {
      try {
        if (!(await robotsAllows(new URL(page)))) {
          blockedByRobots++;
          continue;
        }
        const res = await fetchPublicPage(page, { timeoutMs: 8000 });
        read.push(page);
        for (const { email, context } of extractEmails(res.html)) {
          if (!emailMatchesDomain(email, company.domain)) continue;
          const category = classifyEmail(email, "COMPANY_PAGE");
          if (!category || found.has(email)) continue;
          found.add(email);
          upsertContact({
            companyId: company.id, jobId: null, ownerUserId: null, name: null, title: null, category, email, profileUrl: null,
            companyUrl: `https://${company.domain}`, status: "VERIFIED_PUBLIC_SOURCE",
            evidence: { type: "COMPANY_PAGE", url: res.url, description: `Published on ${company.domain}`, excerpt: truncate(context, 240) },
          });
        }
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
      }
    }
    // Re-check: an email we found on a page we just re-read successfully, which isn't there any more → UNAVAILABLE.
    const previous = all<ContactRow & { urls: string }>(
      `SELECT c.*, GROUP_CONCAT(e.source_url, ' ') AS urls FROM hiring_contacts c JOIN contact_evidence e ON e.contact_id = c.id
       WHERE c.company_id = ? AND c.owner_user_id IS NULL AND e.source_type = 'COMPANY_PAGE' GROUP BY c.id`,
      company.id,
    );
    for (const p of previous) {
      const urls = p.urls.split(" ");
      if (p.email && !found.has(p.email) && urls.every((u) => read.some((r) => u.startsWith(r.replace(/\/$/, ""))))) {
        run("UPDATE hiring_contacts SET verification_status = 'UNAVAILABLE', last_checked_at = ? WHERE id = ?", nowIso(), p.id);
      }
    }
    steps.push({
      label: "Company website",
      outcome:
        `Read ${read.length} of ${pages.length} pages on ${company.domain}` +
        (blockedByRobots ? ` (${blockedByRobots} skipped: robots.txt)` : "") +
        (found.size ? `; found ${[...found].join(", ")}.` : "; no recruiting email is published there (many sites load content with JavaScript)."),
      ok: found.size > 0,
    });
  }

  // 3. Optional web search for public recruiter profiles (shown, not stored)
  const { provider, reason } = getContactSearchProvider();
  if (!provider) {
    steps.push({ label: "Public profiles", outcome: reason!, ok: false });
  } else if (!rateLimit(`contact-search:${userId}`, 15, 60 * 60 * 1000)) {
    steps.push({ label: "Public profiles", outcome: "Hourly search limit reached; try again later.", ok: false });
  } else {
    const family = /engineer|developer|software|data|machine learning|ai\b/i.test(job.title) ? "technical recruiter" : "recruiter";
    const queries = [
      `"${company.name}" ${family} site:linkedin.com/in`,
      `"${company.name}" "talent acquisition"`,
      `"${company.name}" "${job.title}" recruiter`,
    ];
    const seen = new Set<string>();
    let failures = 0;
    for (const q of queries) {
      try {
        for (const r of await provider.search(q)) {
          const cand = parseProfileResult(r, company.name);
          if (!cand || seen.has(cand.url)) continue;
          seen.add(cand.url);
          const sameArea = /technical|engineering|tech/i.test(cand.title) === /engineer|developer|software|data|technical/i.test(job.title) && RECRUITING_TITLE.test(cand.title);
          candidates.push({ ...cand, category: sameArea ? "DEPARTMENT_TA" : "PUBLIC_PROFILE" });
        }
      } catch (e) {
        failures++;
        log.warn("contact_search_failed", { provider: provider.name, kind: e instanceof ProviderError ? e.kind : "unknown" });
      }
    }
    steps.push({
      label: "Public profiles",
      outcome: failures === queries.length
        ? `${provider.label} couldn't be reached.`
        : `${candidates.length} public profile${candidates.length === 1 ? "" : "s"} naming ${company.name} and a recruiting title (via ${provider.label}). Review before saving.`,
      ok: candidates.length > 0,
    });
  }

  return { steps, candidates: candidates.slice(0, 8) };
}

/** Saves a search result the candidate chose, as their own unverified contact. */
export function saveProfileCandidate(userId: number, jobId: number, c: ProfileCandidate & { category: ContactCategory }) {
  const job = getJobForUser(jobId, userId);
  if (!job?.company_id) throw new Error("Job not found");
  return upsertContact({
    companyId: job.company_id, jobId: job.id, ownerUserId: userId, name: c.name, title: c.title, category: c.category,
    email: null, profileUrl: c.url, companyUrl: null, status: "UNVERIFIED",
    evidence: { type: "SEARCH_RESULT", url: c.url, description: "Public search result you saved", excerpt: truncate(c.snippet, 240) },
  });
}

export async function hasMxRecords(domain: string): Promise<boolean> {
  try {
    const records = await Promise.race([dns.resolveMx(domain), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 5000))]);
    // A "null MX" (RFC 7505: one record with an empty exchange) means the domain takes no mail.
    return records.some((r) => r.exchange && r.exchange !== ".");
  } catch {
    return false;
  }
}

/** A contact the candidate found themselves. Email domains get an MX check: that proves the domain takes mail, not that the mailbox exists. */
export async function addManualContact(
  userId: number,
  jobId: number,
  input: { name: string | null; title: string | null; email: string | null; profileUrl: string | null; sourceUrl: string; category: ContactCategory },
) {
  const job = getJobForUser(jobId, userId);
  if (!job?.company_id) return { ok: false, message: "This job has no known company to attach a contact to." };
  let status: VerificationStatus = "UNVERIFIED";
  let note = "Added by you";
  if (input.email) {
    const domain = input.email.split("@")[1];
    if (await hasMxRecords(domain)) {
      status = "DOMAIN_CHECKED";
      note += `; ${domain} accepts email (the individual mailbox is not confirmed)`;
    } else note += `; ${domain} has no mail server records`;
    const company = getCompany(job.company_id);
    if (company?.domain && !emailMatchesDomain(input.email, company.domain)) note += `; not on the company domain ${company.domain}`;
  }
  upsertContact({
    companyId: job.company_id, jobId: job.id, ownerUserId: userId, name: input.name, title: input.title, category: input.category,
    email: input.email, profileUrl: input.profileUrl, companyUrl: null, status,
    evidence: { type: "USER_PROVIDED", url: input.sourceUrl, description: note, excerpt: null },
  });
  return { ok: true, message: status === "DOMAIN_CHECKED" ? "Contact saved. Domain accepts email; the mailbox itself isn't confirmed." : "Contact saved as unverified." };
}

export interface EvidenceRow {
  contact_id: number;
  source_type: string;
  source_url: string;
  description: string;
  excerpt: string | null;
  observed_at: string;
}

/** Contacts visible to this user for a job's company, ranked for that job. */
export function contactsForJob(userId: number, job: JobRow) {
  if (!job.company_id) return [];
  const rows = all<ContactRow>(
    "SELECT * FROM hiring_contacts WHERE company_id = ? AND (owner_user_id IS NULL OR owner_user_id = ?)",
    job.company_id, userId,
  );
  const evidence = evidenceFor(rows.map((r) => r.id));
  return rankContacts(rows, job).map((r) => ({ ...r, evidence_rows: evidence.filter((e) => e.contact_id === r.contact.id) }));
}

export function evidenceFor(ids: number[]): EvidenceRow[] {
  if (!ids.length) return [];
  return all<EvidenceRow>(`SELECT * FROM contact_evidence WHERE contact_id IN (${ids.map(() => "?").join(",")}) ORDER BY observed_at DESC`, ...ids);
}

/** Contacts across every job the user is tracking, plus the ones they added. */
export function contactsForUser(userId: number) {
  return all<ContactRow & { company_name: string; job_title: string | null; app_job_id: number }>(
    `SELECT DISTINCT c.*, co.name AS company_name, j.title AS job_title, a.job_id AS app_job_id
     FROM applications a JOIN jobs j ON j.id = a.job_id JOIN hiring_contacts c ON c.company_id = j.company_id
     JOIN companies co ON co.id = c.company_id
     WHERE a.user_id = ? AND (c.owner_user_id IS NULL OR c.owner_user_id = ?)
     ORDER BY co.name, c.category`,
    userId, userId,
  );
}

export function deleteOwnContact(userId: number, contactId: number) {
  return run("DELETE FROM hiring_contacts WHERE id = ? AND owner_user_id = ?", contactId, userId).changes > 0;
}

export const getContactForUser = (userId: number, contactId: number) =>
  get<ContactRow>("SELECT * FROM hiring_contacts WHERE id = ? AND (owner_user_id IS NULL OR owner_user_id = ?)", contactId, userId);
