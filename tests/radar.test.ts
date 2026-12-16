import { describe, expect, it } from "vitest";
import { companyMomentum, vacancySignal, type VacancyInput } from "@/features/radar/signals";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const base: VacancyInput = { title: "Data Analyst", source: "greenhouse", postedAt: null, sourceUpdatedAt: null, retrievedAt: ago(1), boardSince: ago(1), repostedAfter: null };

describe("vacancySignal", () => {
  it("dates from the employer's own board", () => {
    expect(vacancySignal({ ...base, postedAt: ago(3) }, NOW)).toMatchObject({ verdict: "fresh", ageDays: 3, basis: "Posted 3 days ago on the company's own job board" });
    expect(vacancySignal({ ...base, postedAt: ago(20) }, NOW).verdict).toBe("active");
    expect(vacancySignal({ ...base, postedAt: ago(75) }, NOW).verdict).toBe("aging");
    const old = vacancySignal({ ...base, postedAt: ago(120) }, NOW);
    expect(old.verdict).toBe("stale");
    expect(old.reasons[0]).toMatch(/Open 120 days/);
  });

  it("an undated role on a board watched from day one stays undated, not fresh", () => {
    expect(vacancySignal({ ...base, source: "ashby" }, NOW)).toMatchObject({ verdict: "unknown", ageDays: null });
  });

  it("an undated role that appeared after watching started is dated by its first sighting", () => {
    const v = vacancySignal({ ...base, source: "ashby", boardSince: ago(10), retrievedAt: ago(2) }, NOW);
    expect(v).toMatchObject({ verdict: "fresh", ageDays: 2 });
    expect(v.basis).toMatch(/Appeared on the company's board 2 days ago/);
  });

  it("Ashby's last-published date only counts as a lower bound when it is already old", () => {
    expect(vacancySignal({ ...base, source: "ashby", sourceUpdatedAt: ago(5) }, NOW).verdict).toBe("unknown");
    expect(vacancySignal({ ...base, source: "ashby", sourceUpdatedAt: ago(120) }, NOW).verdict).toBe("stale");
  });

  it("talent pools and reposts are flagged with the reason", () => {
    expect(vacancySignal({ ...base, title: "General Application", postedAt: ago(2) }, NOW).verdict).toBe("stale");
    const re = vacancySignal({ ...base, postedAt: ago(2), repostedAfter: ago(9) }, NOW);
    expect(re.verdict).toBe("aging");
    expect(re.reasons[0]).toMatch(/posted again/);
  });
});

describe("companyMomentum", () => {
  const job = (ageDays: number | null, verdict = "active", department: string | null = "Data") => ({
    title: "x", department, vacancy: { verdict: verdict as never, ageDays, basis: "", reasons: [] },
  });

  it("ranks new roles and recent closures, and explains the score", () => {
    const busy = companyMomentum([job(2, "fresh"), job(5, "fresh"), job(40, "aging", "Eng")], 2);
    const quiet = companyMomentum([job(200, "stale"), job(300, "stale")], 0);
    expect(busy).toMatchObject({ open: 3, new14: 2, closed30: 2, medianAge: 5, teams: ["Data", "Eng"] });
    expect(busy.why).toBe("2 new roles in 14 days · 2 taken down in 30 days · 3 open");
    expect(busy.score).toBeGreaterThan(quiet.score);
  });
});
