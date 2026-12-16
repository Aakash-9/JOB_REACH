import { companyKey, normalizeKey } from "@/lib/text";

export const CONTACT_CATEGORIES = ["VACANCY_RECRUITER", "DEPARTMENT_TA", "RECRUITMENT_EMAIL", "CAREERS_CONTACT", "PUBLIC_PROFILE"] as const;
export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];

export const VERIFICATION_STATUSES = ["VERIFIED_PUBLIC_SOURCE", "DOMAIN_CHECKED", "UNVERIFIED", "STALE", "UNAVAILABLE"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const CATEGORY_LABEL: Record<ContactCategory, string> = {
  VACANCY_RECRUITER: "Named in this job posting",
  DEPARTMENT_TA: "Talent acquisition for this area",
  RECRUITMENT_EMAIL: "Official recruiting email",
  CAREERS_CONTACT: "General careers contact",
  PUBLIC_PROFILE: "Public professional profile",
};

export const STATUS_LABEL: Record<VerificationStatus, string> = {
  VERIFIED_PUBLIC_SOURCE: "Published by the company",
  DOMAIN_CHECKED: "Domain accepts email (mailbox not confirmed)",
  UNVERIFIED: "Unverified",
  STALE: "Stale: not re-checked in 90 days",
  UNAVAILABLE: "No longer published",
};

export interface ContactRow {
  id: number;
  company_id: number;
  job_id: number | null;
  owner_user_id: number | null;
  name: string | null;
  title: string | null;
  category: ContactCategory;
  email: string | null;
  profile_url: string | null;
  company_url: string | null;
  verification_status: VerificationStatus;
  dedupe_key: string;
  discovered_at: string;
  last_checked_at: string;
}

export const STALE_AFTER_DAYS = 90;

/** Status as of now: anything not re-checked for 90 days is shown as STALE. */
export function effectiveStatus(c: Pick<ContactRow, "verification_status" | "last_checked_at">, now = Date.now()): VerificationStatus {
  if (c.verification_status === "UNAVAILABLE") return "UNAVAILABLE";
  if (now - Date.parse(c.last_checked_at) > STALE_AFTER_DAYS * 86_400_000) return "STALE";
  return c.verification_status;
}

// ---------- emails ----------

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi;

/** Emails in text or HTML (mailto: links included), lowercased, de-duplicated, with ~120 chars of context each. */
export function extractEmails(text: string): { email: string; context: string }[] {
  const seen = new Map<string, string>();
  const clean = text.replace(/mailto:/gi, " ");
  for (const m of clean.matchAll(EMAIL_RE)) {
    const email = m[0].toLowerCase().replace(/\.+$/, "");
    if (/\.(png|jpe?g|gif|svg|webp|css|js)$/.test(email) || seen.has(email)) continue;
    const start = Math.max(0, m.index! - 80);
    const context = clean.slice(start, m.index! + m[0].length + 60).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    seen.set(email, context);
  }
  return [...seen.entries()].map(([email, context]) => ({ email, context }));
}

const RECRUITING_LOCAL = /^(recruit|recruiting|recruitment|recruiter|talent|ta|hiring|hire|join|joinus|apply|applications?|campus|university|internships?)([._-]|$)|recruit|talent/;
const CAREERS_LOCAL = /^(careers?|jobs?|hr|people|work|workwithus)([._-]|$)/;
const NEVER_LOCAL = /^(no-?reply|privacy|security|legal|press|media|abuse|support|help|billing|sales|accommodations?|accessibility|dpo|gdpr|ethics|compliance|investors?|ir|partners?)([._-]|$)/;
// General inboxes: a hiring channel only when a job posting itself says to write there.
const GENERAL_LOCAL = /^(info|hello|hi|contact|team|founders?)([._-]|$)/;

/**
 * Is this a recruiting channel? Returns the category, or null for addresses that aren't for candidates
 * (privacy@, support@, accommodations@ ...). Personal-looking addresses only count when the employer
 * published them inside the job posting itself.
 */
export function classifyEmail(email: string, where: "JOB_POSTING" | "COMPANY_PAGE"): ContactCategory | null {
  const local = email.split("@")[0];
  if (NEVER_LOCAL.test(local)) return null;
  if (GENERAL_LOCAL.test(local)) return where === "JOB_POSTING" ? "CAREERS_CONTACT" : null;
  if (RECRUITING_LOCAL.test(local)) return where === "JOB_POSTING" ? "VACANCY_RECRUITER" : "RECRUITMENT_EMAIL";
  if (CAREERS_LOCAL.test(local)) return where === "JOB_POSTING" ? "VACANCY_RECRUITER" : "CAREERS_CONTACT";
  return where === "JOB_POSTING" ? "VACANCY_RECRUITER" : null;
}

/** true when the email's domain is the official domain or one of its subdomains. */
export function emailMatchesDomain(email: string, domain: string | null): boolean {
  if (!domain) return false;
  const host = email.split("@")[1]?.toLowerCase() ?? "";
  const d = domain.toLowerCase().replace(/^www\./, "");
  return host === d || host.endsWith(`.${d}`);
}

/** Does a piece of public text actually refer to this company? (Avoids "Apple" matching "Applied Materials".) */
export function mentionsCompany(text: string, companyName: string): boolean {
  const key = companyKey(companyName);
  if (!key || key.length < 2) return false;
  return ` ${normalizeKey(text)} `.includes(` ${key} `);
}

// ---------- public profile search results ----------

export const RECRUITING_TITLE = /\b(recruit(er|ing|ment)?|talent (acquisition|partner|sourcer|advisor|lead|manager)|sourcer|technical recruiter|university recruiter|campus recruiter|hiring manager|people partner|ta (partner|lead|manager))\b/i;

export interface ProfileCandidate {
  name: string;
  title: string;
  url: string;
  snippet: string;
}

/**
 * Parses a search result such as "Jane Doe - Technical Recruiter - Stripe | LinkedIn".
 * Returns null unless the text names the company AND a recruiting title. No other inference.
 */
export function parseProfileResult(r: { title: string; url: string; description: string }, companyName: string): ProfileCandidate | null {
  const clean = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  const title = clean(r.title);
  const snippet = clean(r.description);
  const parts = title.replace(/\s*[|·]\s*LinkedIn.*$/i, "").split(/\s+[-–—|]\s+/);
  if (parts.length < 2) return null;
  const name = parts[0].trim();
  if (!/^[\p{L}][\p{L}'.-]+(\s[\p{L}][\p{L}'.-]*){1,3}$/u.test(name)) return null; // looks like a person's name
  const role = parts.slice(1).join(" - ");
  const text = `${title} ${snippet}`;
  if (!mentionsCompany(text, companyName)) return null;
  const roleMatch = role.match(RECRUITING_TITLE) ?? snippet.match(RECRUITING_TITLE);
  if (!roleMatch) return null;
  const escaped = companyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const roleTitle = RECRUITING_TITLE.test(role) ? role.replace(new RegExp(`\\s*(-\\s*)?(at|@)?\\s*${escaped}.*$`, "i"), "").trim() : roleMatch[0];
  return { name, title: roleTitle || roleMatch[0], url: r.url, snippet };
}

// ---------- ranking ----------

const BASE: Record<ContactCategory, number> = {
  VACANCY_RECRUITER: 50,
  DEPARTMENT_TA: 40,
  RECRUITMENT_EMAIL: 30,
  CAREERS_CONTACT: 20,
  PUBLIC_PROFILE: 10,
};

const FAMILIES: Record<string, RegExp> = {
  engineering: /engineer|developer|software|devops|sre|backend|frontend|full[- ]?stack|technical|tech\b|machine learning|ml\b|ai\b|data/i,
  design: /design|ux|ui\b|product designer|creative/i,
  product: /product manager|product management|\bpm\b/i,
  sales: /sales|account executive|business development|gtm|go-to-market/i,
  marketing: /marketing|growth|content|brand/i,
  operations: /operations|finance|legal|people|hr\b|recruit/i,
  campus: /intern|graduate|university|campus|early career/i,
};

const familiesOf = (s: string) => Object.entries(FAMILIES).filter(([, re]) => re.test(s)).map(([k]) => k);

export interface RankedContact {
  contact: ContactRow;
  status: VerificationStatus;
  score: number;
  /** Evidence strength in words. Deliberately not a percentage. */
  evidence: "Strong" | "Moderate" | "Limited";
  reasons: string[];
}

export function rankContacts(contacts: ContactRow[], job: { id: number; title: string; department: string | null }, now = Date.now()): RankedContact[] {
  const jobFamilies = familiesOf(`${job.title} ${job.department ?? ""}`);
  return contacts
    .map((c) => {
      const status = effectiveStatus(c, now);
      const reasons: string[] = [];
      let score = BASE[c.category];
      if (c.category === "VACANCY_RECRUITER" && c.job_id !== job.id) {
        score = 35;
        reasons.push("Named in a different posting at this company.");
      } else reasons.push(CATEGORY_LABEL[c.category] + ".");
      if (c.job_id === job.id) {
        score += 15;
        reasons.push("Linked to this specific opening.");
      }
      if (c.title && RECRUITING_TITLE.test(c.title)) {
        score += 10;
        reasons.push(`Recruiting role: ${c.title}.`);
      }
      const shared = c.title ? familiesOf(c.title).filter((f) => jobFamilies.includes(f) && f !== "operations") : [];
      if (shared.length) {
        score += 10;
        reasons.push(`Works on ${shared.join(" / ")} hiring, like this role.`);
      }
      if (c.email) {
        score += 10;
        reasons.push("Has a published business email.");
      } else if (c.profile_url) {
        score += 3;
        reasons.push("Reachable through a public profile only (no published email).");
      }
      const ageDays = (now - Date.parse(c.last_checked_at)) / 86_400_000;
      if (status === "UNAVAILABLE") {
        score -= 100;
        reasons.push("No longer found at its source.");
      } else if (status === "STALE") {
        score -= 15;
        reasons.push(`Last checked ${Math.round(ageDays)} days ago.`);
      } else if (ageDays <= 30) {
        score += 5;
      }
      if (status === "UNVERIFIED") reasons.push("Not confirmed by the company; check before you rely on it.");
      const evidence: RankedContact["evidence"] =
        status === "VERIFIED_PUBLIC_SOURCE" ? "Strong" : status === "DOMAIN_CHECKED" || (status === "UNVERIFIED" && c.owner_user_id == null) ? "Moderate" : "Limited";
      return { contact: c, status, score, evidence, reasons };
    })
    .sort((a, b) => b.score - a.score || a.contact.id - b.contact.id);
}

/** Stable identity for de-duplicating a contact within a company. */
export function contactDedupeKey(c: { email?: string | null; profile_url?: string | null; name?: string | null }): string {
  if (c.email) return `email:${c.email.toLowerCase()}`;
  if (c.profile_url) {
    try {
      const u = new URL(c.profile_url);
      return `url:${u.hostname.replace(/^www\.|^[a-z]{2}\./, "")}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
    } catch {
      /* fall through */
    }
  }
  return `name:${normalizeKey(c.name)}`;
}
