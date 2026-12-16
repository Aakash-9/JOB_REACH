import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get, run } from "@/lib/db";
import { registerBoardsFromUrl } from "@/features/jobs/sync";
import { saveProfile } from "@/features/profile/repo";
import { anonHeadline, displayCompany, feeFor, redact } from "@/features/shortlists/anon";
import { addSamples, removeSamples } from "@/features/shortlists/samples";
import { advance, candidateView, companyView, createShortlist, pipeline, requestIntro, requestsFor, respond } from "@/features/shortlists/service";
import { freshDb, ghJob, makeUser, mockFetch } from "./helpers";

describe("anonymising", () => {
  it("removes name, email, links and phone numbers, keeps dates and numbers", () => {
    const out = redact("Kabir Shah built it (kabir@x.dev, +91 98765 43210, https://kabir.dev) from 2019 - 2023, 35% faster", "Kabir Shah");
    expect(out).toBe("[name] [name] built it ([email], [phone], [link]) from 2019 - 2023, 35% faster");
  });

  it("drops the employer from a headline", () => {
    expect(anonHeadline("Data Analyst at Acme Corp · Pune", "Rohan")).toBe("Data Analyst");
    expect(anonHeadline(null, "Rohan")).toBeNull();
  });

  it("shortens legal company names for display", () => {
    expect(displayCompany("Razorpay Software Private Limited")).toBe("Razorpay");
    expect(displayCompany("Acme, Inc.")).toBe("Acme");
    expect(displayCompany("Limited")).toBe("Limited");
  });

  it("charges 10% of base and refunds for 90 days after the hire", () => {
    const f = feeFor(3_000_000, "2026-12-01T00:00:00.000Z", Date.parse("2026-12-16T00:00:00.000Z"))!;
    expect(f.amount).toBe(300_000);
    expect(f.refundUntil).toBe("2027-03-01T00:00:00.000Z");
    expect(f.inRefundWindow).toBe(true);
    expect(feeFor(null, null)).toBeNull();
  });
});

describe("shortlist loop", () => {
  afterEach(() => vi.unstubAllGlobals());
  let team: number;
  let jobId: number;

  beforeEach(async () => {
    freshDb();
    team = makeUser("team@example.com", "Team Member");
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob({ first_published: new Date(Date.now() - 3 * 86_400_000).toISOString() })] } }]);
    await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme");
    jobId = get<{ id: number }>("SELECT id FROM jobs")!.id;
    // a real user who fits but did NOT opt in: must never be shortlisted
    saveProfile(team, {
      name: "Team Member", headline: "Frontend Engineer", skills: ["React", "TypeScript"], yearsExperience: 5, experienceLevel: null,
      preferredRoles: ["Frontend Engineer"], preferredLocations: [], workArrangements: [], employmentTypes: [], minSalary: null, salaryCurrency: null,
      linkedinUrl: null, useResumeForMatching: true, useResumeForOutreach: false, openToShortlists: false,
    });
  });

  it("needs opted-in candidates", () => {
    expect(createShortlist(team, jobId)).toEqual({ ok: false, message: "No opted-in candidate is a good enough fit for this role yet." });
  });

  it("runs from shortlist to fee, with each side taking only its own step", () => {
    addSamples();
    const kabir = get<{ id: number }>("SELECT id FROM users WHERE name LIKE 'Kabir%'")!.id;
    const s = createShortlist(team, jobId);
    if (!s.ok) throw new Error(s.message);
    expect(createShortlist(team, jobId)).toEqual(s); // one shortlist per role

    const company = companyView(s.token)!;
    const entry = company.candidates.find((c) => get<{ user_id: number }>("SELECT user_id FROM shortlist_candidates WHERE id = ?", c.id)!.user_id === kabir)!;
    expect(entry.card.shown).toEqual(expect.arrayContaining(["React", "TypeScript"]));
    expect(JSON.stringify(company)).not.toMatch(/Kabir|sample\.jobreach|Team Member/);
    expect(get<{ user_id: number }>("SELECT user_id FROM shortlist_candidates WHERE user_id = ?", team)).toBeUndefined();

    // the team can't skip the company's request or the candidate's consent
    expect(advance(entry.id, "INTERVIEWING", null, null).ok).toBe(false);
    expect(requestIntro("x".repeat(24), entry.id)).toBe(false);
    expect(requestIntro(s.token, entry.id)).toBe(true);
    expect(requestIntro(s.token, entry.id)).toBe(false);
    expect(advance(entry.id, "INTERVIEWING", null, null).ok).toBe(false);

    expect(requestsFor(kabir)).toHaveLength(1);
    const cToken = get<{ token: string }>("SELECT token FROM shortlist_candidates WHERE id = ?", entry.id)!.token;
    expect(candidateView(cToken)!.stage).toBe("INTRO_REQUESTED");
    expect(respond(cToken, true)).toBe(true);
    expect(respond(cToken, false)).toBe(false);

    expect(advance(entry.id, "INTERVIEWING", null, null).ok).toBe(true);
    expect(advance(entry.id, "HIRED", null, null)).toEqual({ ok: false, message: "Enter the first-year base salary from the offer." });
    expect(advance(entry.id, "HIRED", 3_000_000, "INR").ok).toBe(true);

    const row = pipeline("http://localhost:3001").flatMap((l) => l.entries).find((e) => e.id === entry.id)!;
    expect(row.stage).toBe("HIRED");
    expect(row.fee?.amount).toBe(300_000);
    expect(row.fee?.inRefundWindow).toBe(true);
    expect(row.intro?.body).toContain("sample-4@sample.jobreach.invalid");
  });

  it("drops a candidate who withdraws before agreeing, and removes samples cleanly", () => {
    addSamples();
    const s = createShortlist(team, jobId);
    if (!s.ok) throw new Error(s.message);
    const before = companyView(s.token)!.candidates.length;
    run("UPDATE candidate_profiles SET open_to_shortlists = 0 WHERE user_id = (SELECT id FROM users WHERE name LIKE 'Kabir%')");
    expect(companyView(s.token)!.candidates.length).toBe(before - 1);
    expect(removeSamples()).toBe(6);
    expect(get<{ n: number }>("SELECT COUNT(*) n FROM shortlist_candidates")!.n).toBe(0);
  });
});
