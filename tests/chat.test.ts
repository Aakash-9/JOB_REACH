import { describe, expect, it } from "vitest";
import { cleanRole, countryOf, headlineFromResume, parsePlace, remoteOpenTo, roleFits, yearsFromResume } from "@/features/chat/service";
import { classifyEmail } from "@/features/contacts/rank";
import { connectNote, linkedinLinks, NOTE_LIMIT } from "@/features/chat/linkedin";
import { deobfuscateEmails, parseHnPost } from "@/features/jobs/sources/hn";
import { buildPitchEmail, checkDraftClaims, pickCompanyLine, resumeEvidence, type OutreachFacts } from "@/features/outreach/draft";

const thread = { id: 1, title: "Ask HN: Who is hiring? (December 2026)" };
const post = (text: string, id = 42) => ({ id, author: "founder", created_at: "2026-12-01T16:02:00.000Z", text });

describe("HN Who is hiring", () => {
  it("decodes obfuscated addresses the poster wrote, and leaves other text alone", () => {
    expect(deobfuscateEmails("mail jane [at] acme [dot] com today")).toBe("mail jane@acme.com today");
    expect(deobfuscateEmails("hiring (at) acme.io")).toBe("hiring@acme.io");
    expect(deobfuscateEmails("we work at Acme dot com")).toBe("we work at Acme dot com");
  });

  it("parses the Company | Role | Location convention with the email from the post", () => {
    const job = parseHnPost(
      post(
        'Acme (YC W24) | Senior Frontend Engineer | REMOTE (India, EU) | Full-time | $90k-$120k<p>We&#x27;re building payroll for small teams. You will own our React and TypeScript app.<p>Email jane [at] acme [dot] com with your resume. <a href="https:&#x2F;&#x2F;acme.com&#x2F;careers">https:&#x2F;&#x2F;acme.com&#x2F;careers</a>',
      ),
      thread,
    )!;
    expect(job.companyName).toBe("Acme");
    expect(job.title).toBe("Senior Frontend Engineer");
    expect(job.location).toBe("REMOTE (India, EU)");
    expect(job.workArrangement).toBe("REMOTE");
    expect(job.descriptionText).toContain("jane@acme.com");
    expect(job.applyUrl).toBe("https://acme.com/careers");
    expect(job.companyWebsite).toBe("https://acme.com");
    expect(job.listingUrl).toBe("https://news.ycombinator.com/item?id=42");
  });

  it("skips comments that aren't job posts", () => {
    expect(parseHnPost(post("Is anyone hiring in Lisbon? Asking for a friend."), thread)).toBeNull();
    expect(parseHnPost({ id: 3, text: null }, thread)).toBeNull();
  });

  it("accepts a general inbox only when a job post says to write there", () => {
    expect(classifyEmail("hello@acme.com", "JOB_POSTING")).toBe("CAREERS_CONTACT");
    expect(classifyEmail("hello@acme.com", "COMPANY_PAGE")).toBeNull();
    expect(classifyEmail("privacy@acme.com", "JOB_POSTING")).toBeNull();
  });
});

describe("chat answers", () => {
  it("tells remote-only, places and anywhere apart", () => {
    expect(parsePlace("Remote")).toEqual({ anywhere: false, remote: true, places: [] });
    expect(parsePlace("Anywhere")).toEqual({ anywhere: true, remote: true, places: [] });
    expect(parsePlace("Bengaluru or remote")).toEqual({ anywhere: false, remote: true, places: ["Bengaluru"] });
    expect(parsePlace("Pune, Mumbai")).toEqual({ anywhere: false, remote: false, places: ["Pune", "Mumbai"] });
  });

  it("reads stated years of experience from a resume, and nothing when it isn't stated", () => {
    expect(yearsFromResume("Frontend engineer with 4+ years of experience. Led a 2 year migration.")).toBe(4);
    expect(yearsFromResume("Frontend engineer. Built things.")).toBeNull();
  });
});

describe("pitch email", () => {
  const resume = "Asha Rao\nExperience\n• Built a React design system used by 40 engineers across 6 product teams\n• Worked on TypeScript build tooling and lint rules\n• Migrated the GraphQL API layer to Node.js, cutting p95 latency by 30%";
  const description = "We're building payroll for small teams across India.\nYou will own our React and TypeScript app.\nWe offer equity and health insurance.";
  const facts = (): OutreachFacts => ({
    candidate: { name: "Asha Rao", email: "asha@example.com", headline: "Frontend engineer", yearsExperience: 4, linkedinUrl: null, skills: ["React", "TypeScript", "GraphQL", "Node.js"] },
    job: { title: "Senior Frontend Engineer", company: "Acme", listingUrl: "https://news.ycombinator.com/item?id=42", requirementSkills: ["React", "TypeScript"] },
    application: null,
    contact: { name: null, title: null, category: "VACANCY_RECRUITER" },
    isFollowUp: false,
    pitch: { companyLine: pickCompanyLine(description, "Acme"), evidence: resumeEvidence(resume, ["React", "TypeScript"]), seenOn: "Hacker News" },
  });

  it("picks the company's own words, not the perks", () => {
    expect(pickCompanyLine(description, "Acme")).toBe("We're building payroll for small teams across India.");
  });

  it("uses the candidate's own resume lines as evidence, achievements first", () => {
    expect(resumeEvidence(resume, ["React", "TypeScript"])).toEqual([
      { skill: "React", line: "Built a React design system used by 40 engineers across 6 product teams." },
      { skill: "TypeScript", line: "Worked on TypeScript build tooling and lint rules." },
    ]);
  });

  it("introduces the candidate, names the company and role, and passes the fact check", () => {
    const { subject, body } = buildPitchEmail(facts());
    expect(subject).toBe("Senior Frontend Engineer at Acme: Asha Rao");
    expect(body).toContain("I'm Asha Rao, Frontend engineer with 4 years of experience.");
    expect(body).toContain("on Hacker News");
    expect(body).toContain('What caught my attention: "We\'re building payroll for small teams across India."');
    expect(body).toContain("- React: Built a React design system");
    expect(checkDraftClaims(`${subject}\n${body}`, facts())).toEqual([]);
  });

  it("still flags claims the candidate added that their information doesn't support", () => {
    const { subject, body } = buildPitchEmail(facts());
    expect(checkDraftClaims(`${subject}\n${body}\nI'm also an expert in Kubernetes.`, facts()).join(" ")).toMatch(/Kubernetes/);
  });
});

describe("chat matching", () => {
  const job = (title: string, source: "hn" | "greenhouse" = "greenhouse", header = "") => ({ title, source, description_text: `${header}\nbody` });

  it("keeps the asked-for role and drops other engineering roles", () => {
    expect(roleFits("Frontend Engineer", job("Senior Full-Stack Engineer (Frontend-Leaning)"))).toBe(true);
    expect(roleFits("Frontend Engineer", job("Senior Front-End Engineer"))).toBe(true);
    expect(roleFits("Frontend Engineer", job("DevOps Engineer"))).toBe(false);
    expect(roleFits("Frontend Engineer", job("Open roles (see post)", "hn", "Acme | Backend, Frontend and ML engineers | Remote"))).toBe(true);
    expect(roleFits("Software Engineer", job("Software Engineer II"))).toBe(true);
    expect(roleFits("Product Designer", job("Product Manager"))).toBe(false);
  });

  it("takes the candidate's title from the top of their resume, never from elsewhere", () => {
    expect(headlineFromResume("Asha Rao\nFrontend Engineer · Bengaluru · asha@example.com\n...")).toBe("Frontend Engineer");
    expect(headlineFromResume("Asha Rao\nasha@example.com\nSummary")).toBeNull();
  });

  it("splits HN-style paragraphs (opening <p> only) into lines", () => {
    const job = parseHnPost(post("Braid | DevOps Engineer | REMOTE (US only)<p>Braid makes banks developer friendly, and we move money over ACH and wire every day for partner banks."), thread)!;
    expect(job.location).toBe("REMOTE (US only)");
    expect(job.descriptionText.split("\n")[0]).toBe("Braid | DevOps Engineer | REMOTE (US only)");
  });
});

describe("chat filters", () => {
  it("keeps remote jobs that can hire where the candidate is", () => {
    expect(remoteOpenTo("REMOTE (US only)", ["Bengaluru"])).toBe(false);
    expect(remoteOpenTo("REMOTE (US or India)", ["Bengaluru"])).toBe(true);
    expect(remoteOpenTo("REMOTE (worldwide)", ["Bengaluru"])).toBe(true);
    expect(remoteOpenTo("Remote", ["Bengaluru"])).toBe(true);
    expect(remoteOpenTo("REMOTE (US only)", [])).toBe(true); // no place given: can't judge
  });

  it("matches developer and engineer titles, and not unrelated roles", () => {
    const j = (title: string) => ({ title, source: "greenhouse" as const, description_text: "" });
    expect(roleFits("Software Engineer", j("Full-Stack Software Developer"))).toBe(true);
    expect(roleFits("Software Engineer", j("Independent Sales Rep, AI Voice Calling Software"))).toBe(false);
  });

  it("drops posts the poster marked closed, but not posts that mention closing something", () => {
    expect(parseHnPost(post("APPLICATIONS CLOSED Stradem | Full-Stack Engineer | REMOTE<p>We build trading tools for small funds, and we're hiring engineers to own the product end to end."), thread)).toBeNull();
    expect(parseHnPost(post("Acme | Frontend Engineer | REMOTE<p>We just closed our Series A and are hiring engineers to build our payroll product for small teams."), thread)).not.toBeNull();
  });
});

describe("HN header edge cases", () => {
  it("never takes a bare link as the role or the location", () => {
    const job = parseHnPost(post("Artificial Analysis | https://artificialanalysis.ai | Full Stack, AI/ML, Member of Technical Staff | ONSITE (San Francisco)<p>We benchmark AI models and publish independent analysis used by engineers at thousands of companies."), thread)!;
    expect(job.title).toBe("Full Stack, AI/ML, Member of Technical Staff");
    expect(job.location).toBe("ONSITE (San Francisco)");
  });
});

describe("cleanRole", () => {
  it("drops search filler and keeps the role", () => {
    expect(cleanRole("live search job roles for data analyst role")).toBe("data analyst");
    expect(cleanRole("find me Senior Frontend Engineer jobs in")).toBe("Senior Frontend Engineer");
    expect(cleanRole("Product Designer")).toBe("Product Designer");
    expect(cleanRole("jobs")).toBe("jobs");
  });
});

describe("city searches and remote jobs", () => {
  it("maps Indian cities to India", () => {
    expect(countryOf(["pune"])).toBe("India");
    expect(countryOf(["Berlin"])).toBeNull();
  });
  it("strict mode keeps only remote jobs that name the candidate's country or worldwide", () => {
    expect(remoteOpenTo("Remote (India, United States)", ["pune"], true)).toBe(true);
    expect(remoteOpenTo("Remote, Worldwide", ["pune"], true)).toBe(true);
    expect(remoteOpenTo("Remote", ["pune"], true)).toBe(false);
    expect(remoteOpenTo("Remote (United States)", ["pune"], true)).toBe(false);
    expect(remoteOpenTo("Remote", ["pune"])).toBe(true);
  });
  it("search filler is dropped from the user's phrasing", () => {
    expect(cleanRole("search job roles for data analyst")).toBe("data analyst");
  });
});

describe("linkedin fallback", () => {
  it("builds LinkedIn search links, never a guessed profile", () => {
    const li = linkedinLinks('Acme "AI"', "Data Analyst");
    for (const url of Object.values(li)) expect(url.startsWith("https://www.linkedin.com/search/results/")).toBe(true);
    expect(decodeURIComponent(li.recruiters)).toContain('"Acme AI" (recruiter OR "talent acquisition"');
  });

  it("keeps the connect note within the free-account limit and uses only given skills", () => {
    const n = connectNote("Razorpay", "Senior Data Analyst", ["SQL", "Python", "Tableau"]);
    expect(n).toBe("Hi, I saw Razorpay is hiring a Senior Data Analyst. I work with SQL, Python and Tableau and applied on your site. Could you point me to the hiring manager? Thanks!");
    const long = connectNote("A Very Long Company Name Incorporated Worldwide", "Principal Staff Software Engineer, Distributed Infrastructure Platform", ["Kubernetes", "Distributed Systems", "Golang"]);
    expect(long.length).toBeLessThanOrEqual(NOTE_LIMIT);
    expect(connectNote("X", "Analyst", [])).toContain("I'm interested");
  });
});
