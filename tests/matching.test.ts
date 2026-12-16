import { describe, expect, it } from "vitest";
import { extractRequirements, matchJob, yearsAsked, type CandidateFacts, type JobFacts } from "@/features/matching/match";
import { findSkills } from "@/features/matching/skills";

const candidate = (over: Partial<CandidateFacts> = {}): CandidateFacts => ({
  profileSkills: ["React", "TypeScript", "CSS"],
  resumeSkills: [],
  yearsExperience: 3,
  preferredRoles: ["Frontend Engineer"],
  preferredLocations: [],
  workArrangements: ["REMOTE"],
  employmentTypes: ["FULL_TIME"],
  minSalary: null,
  salaryCurrency: null,
  ...over,
});

const job = (over: Partial<JobFacts> = {}): JobFacts => ({
  title: "Frontend Engineer",
  descriptionText: "Requirements:\n- 2+ years of experience building web apps\n- React and TypeScript\nNice to have:\n- GraphQL",
  descriptionIsSnippet: false,
  location: "Remote",
  workArrangement: "REMOTE",
  employmentType: "FULL_TIME",
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryText: null,
  sourceLabel: "Greenhouse",
  ...over,
});

describe("skill extraction", () => {
  it("finds skills with symbols and avoids false friends", () => {
    expect(findSkills("C++, C#, .NET and Node.js")).toEqual(expect.arrayContaining(["C++", "C#", ".NET", "Node.js"]));
    expect(findSkills("JavaScript only")).not.toContain("Java");
    expect(findSkills("our go-to-market team")).not.toContain("Go");
    expect(findSkills("We use Go, Python")).toEqual(expect.arrayContaining(["Go", "Python"]));
    expect(findSkills("React Native apps")).toEqual(["React Native"]);
  });

  it("separates required from nice-to-have", () => {
    const reqs = extractRequirements(job().descriptionText);
    expect(reqs).toContainEqual({ skill: "React", importance: "required" });
    expect(reqs).toContainEqual({ skill: "GraphQL", importance: "preferred" });
  });

  it("reads years of experience but ignores nice-to-have lines", () => {
    expect(yearsAsked("Requirements:\n- 5+ years of experience in backend")).toBe(5);
    expect(yearsAsked("Preferred:\n- 8 years of experience")).toBeNull();
    expect(yearsAsked("We were founded 10 years ago")).toBeNull();
  });
});

describe("matching", () => {
  it("explains a strong match with demonstrated skills", () => {
    const m = matchJob(job(), candidate());
    expect(m.label).toBe("Strong fit");
    expect(m.why.join(" ")).toMatch(/React and TypeScript/);
    expect(m.why).toContain("Remote, as you prefer.");
  });

  it("treats a skill missing from the profile as 'not evidenced', not as missing", () => {
    const m = matchJob(job(), candidate());
    const gql = m.requirements.find((r) => r.skill === "GraphQL")!;
    expect(gql.evidence).toBeNull();
    expect(m.notMet).toEqual([]); // not a 'requirement not met'
  });

  it("counts resume evidence separately from profile evidence", () => {
    const m = matchJob(job(), candidate({ resumeSkills: ["GraphQL"] }));
    expect(m.requirements.find((r) => r.skill === "GraphQL")!.evidence).toBe("resume");
  });

  it("flags preference conflicts and unmet stated requirements", () => {
    const m = matchJob(job({ workArrangement: "ONSITE", employmentType: "INTERNSHIP", descriptionText: "Requirements:\n- 6+ years of experience with React" }), candidate());
    expect(m.conflicts.join(" ")).toMatch(/On-site; you prefer remote/);
    expect(m.conflicts.join(" ")).toMatch(/Internship; you're looking for full-time/);
    expect(m.notMet[0]).toMatch(/6\+ years.*says 3 years/);
  });

  it("treats old and new city names as the same place", () => {
    const m = matchJob(job({ location: "Bengaluru", workArrangement: "HYBRID" }), candidate({ preferredLocations: ["Bangalore"], workArrangements: ["HYBRID"] }));
    expect(m.why.join(" ")).toMatch(/Located in Bangalore/);
    expect(m.conflicts).toEqual([]);
  });

  it("lists unknowns instead of guessing", () => {
    const m = matchJob(job({ workArrangement: "UNKNOWN", employmentType: "UNKNOWN", descriptionText: "Great team.", descriptionIsSnippet: true, sourceLabel: "Jooble" }), candidate({ yearsExperience: null }));
    expect(m.unknowns.join(" ")).toMatch(/Work arrangement/);
    expect(m.unknowns.join(" ")).toMatch(/Employment type/);
    expect(m.unknowns.join(" ")).toMatch(/Salary isn't published/);
    expect(m.unknowns.join(" ")).toMatch(/excerpt.*Jooble/);
    expect(m.unknowns.join(" ")).toMatch(/No specific skills/);
  });

  it("flags a salary below the candidate's minimum, same currency only", () => {
    expect(matchJob(job({ salaryMax: 50000, salaryCurrency: "USD" }), candidate({ minSalary: 80000, salaryCurrency: "USD" })).conflicts.join()).toMatch(/below your minimum/);
    expect(matchJob(job({ salaryMax: 50000, salaryCurrency: "INR" }), candidate({ minSalary: 80000, salaryCurrency: "USD" })).conflicts).toEqual([]);
  });

  it("ranks consistently: same input → same score; better fits score higher", () => {
    const a = matchJob(job(), candidate());
    expect(matchJob(job(), candidate())).toEqual(a);
    const worse = matchJob(job({ title: "Backend Engineer", descriptionText: "Requirements:\n- Java and Kafka" }), candidate());
    expect(worse.score).toBeLessThan(a.score);
  });
});
