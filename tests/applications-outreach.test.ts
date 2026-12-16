import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { all, get, run } from "@/lib/db";
import { getApplication, listApplications, markApplied, refreshFollowUps, saveJob, updateStatus } from "@/features/applications/service";
import { importJobFromUrl } from "@/features/jobs/import";
import { getJobForUser } from "@/features/jobs/repo";
import { registerBoardsFromUrl } from "@/features/jobs/sync";
import { buildEmailDraft, buildLinkedInDraft, checkDraftClaims, mailtoHref, LINKEDIN_NOTE_LIMIT, type OutreachFacts } from "@/features/outreach/draft";
import { generateDrafts, listDrafts, markDraftSent, updateDraft } from "@/features/outreach/service";
import { saveProfile } from "@/features/profile/repo";
import { freshDb, ghJob, makeUser, mockFetch } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

let a: number;
let b: number;
let jobId: number;

beforeEach(async () => {
  freshDb();
  delete process.env.ANTHROPIC_API_KEY;
  a = makeUser("a@example.com", "Asha Rao");
  b = makeUser("b@example.com", "Bo Chen");
  mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob()] } }]);
  await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme");
  jobId = get<{ id: number }>("SELECT id FROM jobs")!.id;
  saveProfile(a, {
    name: "Asha Rao", headline: "Frontend engineer", skills: ["React", "CSS"], yearsExperience: 4, experienceLevel: "MID",
    preferredRoles: [], preferredLocations: [], workArrangements: [], employmentTypes: [], minSalary: null, salaryCurrency: null,
    linkedinUrl: "https://www.linkedin.com/in/asha", useResumeForMatching: true, useResumeForOutreach: false,
    openToShortlists: false,
  });
});

describe("applications", () => {
  it("saving is not applying; 'I've applied' creates one application with a follow-up date", () => {
    const saved = saveJob(a, jobId);
    expect(saved.status).toBe("SAVED");
    expect(saved.applied_at).toBeNull();
    const r = markApplied(a, jobId, { appliedAt: "2026-12-01T00:00:00.000Z" });
    expect(r.app.status).toBe("APPLIED");
    expect(r.app.next_follow_up_at).toBe("2026-12-08T00:00:00.000Z");
    expect(r.app.application_url).toBe("https://job-boards.greenhouse.io/acme/jobs/101");
  });

  it("prevents duplicates and never moves a later stage backwards", () => {
    markApplied(a, jobId);
    updateStatus(a, getApplication(a, 1)!.id, "INTERVIEW");
    const again = markApplied(a, jobId);
    expect(again.created).toBe(false);
    expect(again.app.status).toBe("INTERVIEW");
    saveJob(a, jobId);
    expect(get<{ n: number }>("SELECT COUNT(*) n FROM applications")!.n).toBe(1);
  });

  it("records status changes as events and turns overdue follow-ups into FOLLOW_UP_DUE", () => {
    const { app } = markApplied(a, jobId, { appliedAt: "2026-01-01T00:00:00.000Z" });
    refreshFollowUps(a);
    expect(getApplication(a, app.id)!.status).toBe("FOLLOW_UP_DUE");
    expect(updateStatus(a, app.id, "REJECTED", "Got an email")).toBe(true);
    expect(getApplication(a, app.id)!.next_follow_up_at).toBeNull();
    expect(all<{ to_status: string }>("SELECT to_status FROM application_events ORDER BY id").map((e) => e.to_status)).toEqual(["APPLIED", "FOLLOW_UP_DUE", "REJECTED"]);
  });

  it("isolates users: B can't read or change A's applications, or see A's private imports", async () => {
    const { app } = markApplied(a, jobId);
    expect(getApplication(b, app.id)).toBeUndefined();
    expect(updateStatus(b, app.id, "OFFER")).toBe(false);
    expect(listApplications(b)).toEqual([]);
    const imp = await importJobFromUrl(a, "https://www.linkedin.com/jobs/view/123", { title: "Data Analyst", company: "Zeta" });
    expect(imp.ok).toBe(true);
    expect(getJobForUser(imp.jobId!, a)).toBeDefined();
    expect(getJobForUser(imp.jobId!, b)).toBeUndefined();
    expect(() => saveJob(b, imp.jobId!)).toThrow();
  });

  it("asks for title/company on LinkedIn links instead of reading LinkedIn", async () => {
    const calls = mockFetch([]);
    const r = await importJobFromUrl(a, "https://www.linkedin.com/jobs/view/123", {});
    expect(r).toMatchObject({ ok: false, needsDetails: true });
    expect(calls).toEqual([]); // LinkedIn was never fetched
  });
});

describe("outreach", () => {
  const facts = (over: Partial<OutreachFacts> = {}): OutreachFacts => ({
    candidate: { name: "Asha Rao", email: "a@example.com", headline: "Frontend engineer", yearsExperience: 4, linkedinUrl: null, skills: ["React", "CSS"] },
    job: { title: "Senior Frontend Engineer", company: "Acme", listingUrl: "https://job-boards.greenhouse.io/acme/jobs/101", requirementSkills: ["React", "TypeScript", "Kubernetes"] },
    application: { appliedAt: "2026-12-01T00:00:00.000Z", source: null },
    contact: { name: "Priya Nair", title: "Technical Recruiter", category: "DEPARTMENT_TA" },
    isFollowUp: false,
    ...over,
  });

  it("uses the candidate's and job's real details", () => {
    const d = buildEmailDraft(facts());
    expect(d.subject).toBe("Application: Senior Frontend Engineer (Asha Rao)");
    expect(d.body).toMatch(/^Hi Priya,/);
    expect(d.body).toContain("Senior Frontend Engineer role at Acme");
    expect(d.body).toContain("1 December");
    expect(d.body).toContain("I have 4 years of experience.");
  });

  it("never claims job skills the candidate hasn't shown", () => {
    const d = buildEmailDraft(facts());
    expect(d.body).toContain("React");
    expect(d.body).not.toMatch(/TypeScript|Kubernetes/);
    expect(checkDraftClaims(d.subject + "\n" + d.body, facts())).toEqual([]);
  });

  it("fact-checks edited or generated text", () => {
    const issues = checkDraftClaims("Hi! As we discussed, I have 9 years with Kubernetes at Acme as a Senior Frontend Engineer. Please reply urgently.", facts());
    expect(issues.join(" | ")).toMatch(/Kubernetes/);
    expect(issues.join(" | ")).toMatch(/9 years/);
    expect(issues.join(" | ")).toMatch(/previous conversation/);
    expect(issues.join(" | ")).toMatch(/urgency/);
  });

  it("works with no contact, and keeps LinkedIn notes within the limit", () => {
    const d = buildEmailDraft(facts({ contact: null }));
    expect(d.body).toMatch(/^Hello,/);
    expect(d.body).toContain("pass my application");
    const li = buildLinkedInDraft(facts({ job: { ...facts().job, title: "x".repeat(400) } }));
    expect(li.body.length).toBeLessThanOrEqual(LINKEDIN_NOTE_LIMIT);
  });

  it("builds mailto links only for real addresses", () => {
    expect(mailtoHref("talent@acme.com", "Hi there", "a&b")).toBe("mailto:talent@acme.com?subject=Hi%20there&body=a%26b");
    expect(mailtoHref("not an email", "s", "b")).toBeNull();
    expect(mailtoHref(null, "s", "b")).toBeNull();
  });

  it("drafts are editable, and 'sent' is recorded only after explicit confirmation", async () => {
    const { app } = markApplied(a, jobId);
    await generateDrafts(a, app.id, null, false);
    const email = listDrafts(a).find((d) => d.channel === "EMAIL")!;
    expect(updateDraft(a, email.id, "New subject", "Edited body")).toBe(true);
    expect(updateDraft(b, email.id, "x", "hijack")).toBe(false);
    expect(markDraftSent(a, email.id, false).ok).toBe(false);
    expect(get<{ n: number }>("SELECT COUNT(*) n FROM outreach_events")!.n).toBe(0);
    expect(markDraftSent(a, email.id, true).ok).toBe(true);
    expect(get<{ n: number }>("SELECT COUNT(*) n FROM outreach_events")!.n).toBe(1);
    expect(updateDraft(a, email.id, "x", "y")).toBe(false); // sent drafts are history, not editable
    expect(getApplication(a, app.id)!.last_contact_at).not.toBeNull();
    run("SELECT 1");
  });
});
