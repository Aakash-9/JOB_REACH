import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({
  default: {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    resolveMx: async (d: string) => (d === "acme.com" ? [{ exchange: "mx.acme.com", priority: 1 }] : []),
  },
}));

import { all, get, run } from "@/lib/db";
import {
  classifyEmail,
  effectiveStatus,
  emailMatchesDomain,
  extractEmails,
  mentionsCompany,
  parseProfileResult,
  rankContacts,
  type ContactRow,
} from "@/features/contacts/rank";
import { getContactSearchProvider } from "@/features/contacts/search-providers";
import { addManualContact, contactsForJob, discoverContacts, upsertContact } from "@/features/contacts/service";
import { registerBoardsFromUrl } from "@/features/jobs/sync";
import { freshDb, ghJob, makeUser, mockFetch } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

const contact = (over: Partial<ContactRow>): ContactRow => ({
  id: 1, company_id: 1, job_id: null, owner_user_id: null, name: null, title: null, category: "CAREERS_CONTACT", email: null,
  profile_url: null, company_url: null, verification_status: "VERIFIED_PUBLIC_SOURCE", dedupe_key: "k",
  discovered_at: new Date().toISOString(), last_checked_at: new Date().toISOString(), ...over,
});

describe("contact rules", () => {
  it("accepts recruiting addresses and rejects non-recruiting ones", () => {
    expect(classifyEmail("recruiting@acme.com", "COMPANY_PAGE")).toBe("RECRUITMENT_EMAIL");
    expect(classifyEmail("careers@acme.com", "COMPANY_PAGE")).toBe("CAREERS_CONTACT");
    expect(classifyEmail("privacy@acme.com", "COMPANY_PAGE")).toBeNull();
    expect(classifyEmail("accommodations@acme.com", "JOB_POSTING")).toBeNull();
    expect(classifyEmail("jane.doe@acme.com", "COMPANY_PAGE")).toBeNull(); // personal address on a random page: not used
    expect(classifyEmail("jane.doe@acme.com", "JOB_POSTING")).toBe("VACANCY_RECRUITER"); // named in the posting itself
  });

  it("associates emails and text with the right company only", () => {
    expect(emailMatchesDomain("talent@eu.acme.com", "acme.com")).toBe(true);
    expect(emailMatchesDomain("talent@acme.com.evil.io", "acme.com")).toBe(false);
    expect(mentionsCompany("Recruiter at Apple", "Apple Inc.")).toBe(true);
    expect(mentionsCompany("Recruiter at Applied Materials", "Apple")).toBe(false);
  });

  it("extracts emails from HTML and mailto links, ignoring image names", () => {
    const found = extractEmails('<a href="mailto:jobs@acme.com">Write to us</a> logo@2x.png careers@acme.com');
    expect(found.map((f) => f.email)).toEqual(["jobs@acme.com", "careers@acme.com"]);
  });

  it("parses a public profile result only when company AND recruiting title are present", () => {
    expect(parseProfileResult({ title: "Priya Nair - Technical Recruiter - Acme | LinkedIn", url: "https://in.linkedin.com/in/priya", description: "Hiring engineers at Acme" }, "Acme")).toMatchObject({ name: "Priya Nair", title: "Technical Recruiter" });
    expect(parseProfileResult({ title: "Priya Nair - Software Engineer - Acme | LinkedIn", url: "u", description: "" }, "Acme")).toBeNull();
    expect(parseProfileResult({ title: "Priya Nair - Technical Recruiter - Globex | LinkedIn", url: "u", description: "" }, "Acme")).toBeNull();
  });

  it("ranks a recruiter tied to this vacancy above a generic inbox, and explains why", () => {
    const ranked = rankContacts(
      [
        contact({ id: 1, category: "CAREERS_CONTACT", email: "careers@acme.com" }),
        contact({ id: 2, category: "VACANCY_RECRUITER", job_id: 9, email: "recruiting@acme.com" }),
        contact({ id: 3, category: "DEPARTMENT_TA", name: "Priya", title: "Technical Recruiter", profile_url: "https://x", verification_status: "UNVERIFIED" }),
      ],
      { id: 9, title: "Frontend Engineer", department: "Engineering" },
    );
    expect(ranked.map((r) => r.contact.id)).toEqual([2, 3, 1]);
    expect(ranked[0].reasons).toContain("Linked to this specific opening.");
    expect(ranked[1].evidence).toBe("Moderate");
    expect(ranked[1].reasons.join(" ")).toMatch(/Not confirmed by the company/);
  });

  it("shows contacts not re-checked in 90 days as STALE, and pushes unavailable ones to the bottom", () => {
    const old = new Date(Date.now() - 120 * 86_400_000).toISOString();
    expect(effectiveStatus({ verification_status: "VERIFIED_PUBLIC_SOURCE", last_checked_at: old })).toBe("STALE");
    const ranked = rankContacts([contact({ id: 1, verification_status: "UNAVAILABLE", category: "VACANCY_RECRUITER" }), contact({ id: 2 })], { id: 1, title: "x", department: null });
    expect(ranked[0].contact.id).toBe(2);
  });

  it("reports an unsupported or unconfigured search provider instead of faking results", () => {
    expect(getContactSearchProvider({}).provider).toBeNull();
    expect(getContactSearchProvider({ CONTACT_SEARCH_PROVIDER: "magicdb" }).reason).toMatch(/Unsupported/);
    expect(getContactSearchProvider({ CONTACT_SEARCH_PROVIDER: "brave" }).reason).toMatch(/BRAVE_SEARCH_API_KEY/);
    expect(getContactSearchProvider({ BRAVE_SEARCH_API_KEY: "k" }).provider?.name).toBe("brave");
  });
});

describe("contact discovery", () => {
  let userId: number;
  beforeEach(async () => {
    freshDb();
    userId = makeUser();
    delete process.env.BRAVE_SEARCH_API_KEY;
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob()] } }]);
    await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme");
    run("UPDATE companies SET domain = 'acme.com', domain_source = 'test'");
  });

  const jobId = () => get<{ id: number }>("SELECT id FROM jobs")!.id;

  it("finds the posting's email and the careers page email, with evidence, and never invents others", async () => {
    mockFetch([
      { match: /robots\.txt/, status: 404, text: "" },
      { match: /acme\.com\/careers$/, text: '<footer>Questions? <a href="mailto:talent@acme.com">talent@acme.com</a> or press@acme.com or someone@gmail.com</footer>' },
      { match: /acme\.com/, status: 404, text: "" },
    ]);
    const report = await discoverContacts(userId, jobId());
    const rows = all<{ email: string; category: string; verification_status: string; job_id: number | null }>("SELECT email, category, verification_status, job_id FROM hiring_contacts ORDER BY email");
    expect(rows).toEqual([
      { email: "recruiting@acme.com", category: "VACANCY_RECRUITER", verification_status: "VERIFIED_PUBLIC_SOURCE", job_id: jobId() },
      { email: "talent@acme.com", category: "RECRUITMENT_EMAIL", verification_status: "VERIFIED_PUBLIC_SOURCE", job_id: null },
    ]);
    expect(all("SELECT source_type FROM contact_evidence ORDER BY source_type")).toEqual([{ source_type: "COMPANY_PAGE" }, { source_type: "JOB_POSTING" }]);
    expect(report.steps.find((s) => s.label === "Public profiles")!.outcome).toMatch(/No web search provider/);
  });

  it("doesn't duplicate contacts on a second run, and marks a removed email UNAVAILABLE", async () => {
    mockFetch([{ match: /robots\.txt/, status: 404, text: "" }, { match: /acme\.com\/(careers|jobs|contact)?$/, text: "talent@acme.com" }]);
    await discoverContacts(userId, jobId());
    await discoverContacts(userId, jobId());
    expect(get<{ n: number }>("SELECT COUNT(*) n FROM hiring_contacts")!.n).toBe(2);
    mockFetch([{ match: /robots\.txt/, status: 404, text: "" }, { match: /acme\.com/, text: "no emails any more" }]);
    await discoverContacts(userId, jobId());
    expect(get<{ verification_status: string }>("SELECT verification_status FROM hiring_contacts WHERE email = 'talent@acme.com'")!.verification_status).toBe("UNAVAILABLE");
  });

  it("handles a missing email: profile-only contacts are allowed but labelled", () => {
    const job = get<{ id: number; company_id: number }>("SELECT id, company_id FROM jobs")!;
    upsertContact({
      companyId: job.company_id, jobId: job.id, ownerUserId: userId, name: "Priya Nair", title: "Technical Recruiter", category: "DEPARTMENT_TA",
      email: null, profileUrl: "https://www.linkedin.com/in/priya", companyUrl: null, status: "UNVERIFIED",
      evidence: { type: "SEARCH_RESULT", url: "https://www.linkedin.com/in/priya", description: "saved", excerpt: null },
    });
    const [r] = contactsForJob(userId, get("SELECT * FROM jobs")!);
    expect(r.contact.email).toBeNull();
    expect(r.reasons.join(" ")).toMatch(/public profile only/);
  });

  it("MX-checked manual emails are DOMAIN_CHECKED, never 'verified'; other users can't see them", async () => {
    await addManualContact(userId, jobId(), { name: "Ravi", title: "Recruiter", email: "ravi@acme.com", profileUrl: null, sourceUrl: "https://acme.com/team", category: "DEPARTMENT_TA" });
    await addManualContact(userId, jobId(), { name: "X", title: null, email: "x@nomail.example", profileUrl: null, sourceUrl: "https://x", category: "PUBLIC_PROFILE" });
    const statuses = all<{ email: string; verification_status: string }>("SELECT email, verification_status FROM hiring_contacts ORDER BY email");
    expect(statuses).toEqual([
      { email: "ravi@acme.com", verification_status: "DOMAIN_CHECKED" },
      { email: "x@nomail.example", verification_status: "UNVERIFIED" },
    ]);
    const other = makeUser("b@example.com", "Bo");
    expect(contactsForJob(other, get("SELECT * FROM jobs")!)).toEqual([]);
  });
});
