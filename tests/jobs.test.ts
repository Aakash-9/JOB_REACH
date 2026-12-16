import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { all, get, run } from "@/lib/db";
import { fetchJson, isPublicAddress, parsePublicUrl, ProviderError, robotsTxtAllows } from "@/lib/http";
import { htmlToText } from "@/lib/text";
import { dedupeJobs } from "@/features/jobs/dedupe";
import { parseJsonLdJobPosting } from "@/features/jobs/import";
import { refreshFreshness } from "@/features/jobs/repo";
import { ashby, normalizeAshbyJob } from "@/features/jobs/sources/ashby";
import { normalizeHimalayasJob, normalizeJoobleJob } from "@/features/jobs/sources/aggregators";
import { greenhouse, normalizeGreenhouseJob } from "@/features/jobs/sources/greenhouse";
import { lever } from "@/features/jobs/sources/lever";
import { registerBoardsFromUrl, syncBoard, type JobSourceRow } from "@/features/jobs/sync";
import { freshDb, ghJob, mockFetch } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

describe("normalisation", () => {
  it("normalises a Greenhouse post, decoding escaped HTML and keeping the original URL", () => {
    const j = normalizeGreenhouseJob(ghJob() as never, "acme", "Acme")!;
    expect(j.externalId).toBe("acme:101");
    expect(j.workArrangement).toBe("REMOTE");
    expect(j.applyUrl).toBe("https://job-boards.greenhouse.io/acme/jobs/101");
    expect(j.descriptionText).toContain("- React and TypeScript");
    expect(j.descriptionText).not.toContain("&lt;");
    expect(j.postedAt).toBe("2026-11-20T15:00:00.000Z");
    expect(j.salary).toBeNull(); // nothing stated → nothing invented
  });

  it("handles prospect posts (internal_job_id null) and missing descriptions", () => {
    const j = normalizeGreenhouseJob(ghJob({ internal_job_id: null, content: null }) as never, "acme", null)!;
    expect(j.extra.prospect).toBe(true);
    expect(j.descriptionText).toBe("");
    expect(j.companyName).toBe("Acme");
  });

  it("drops a post whose application URL is invalid", () => {
    expect(normalizeGreenhouseJob(ghJob({ absolute_url: "javascript:alert(1)" }) as never, "acme", null)).toBeNull();
    expect(normalizeGreenhouseJob(ghJob({ absolute_url: "not a url" }) as never, "acme", null)).toBeNull();
  });

  it("reads Ashby compensation, and never uses publishedAt as a posting date", () => {
    const j = normalizeAshbyJob(
      {
        id: "u1", title: "Product Designer", jobUrl: "https://jobs.ashbyhq.com/acme/u1", applyUrl: "https://jobs.ashbyhq.com/acme/u1/application",
        workplaceType: "Hybrid", employmentType: "FullTime", publishedAt: "2026-12-01T00:00:00Z", descriptionPlain: "Design things",
        compensation: { scrapeableCompensationSalarySummary: "$81K - $87K", summaryComponents: [{ compensationType: "Salary", interval: "1 YEAR", currencyCode: "USD", minValue: 81000, maxValue: 87000 }] },
      },
      "acme",
    )!;
    expect(j.salary).toMatchObject({ min: 81000, max: 87000, currency: "USD", text: "$81K - $87K" });
    expect(j.workArrangement).toBe("HYBRID");
    expect(j.employmentType).toBe("FULL_TIME");
    expect(j.postedAt).toBeNull();
    expect(j.sourceUpdatedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("skips unlisted Ashby jobs", async () => {
    mockFetch([{ match: /api\.ashbyhq\.com/, json: { jobs: [
      { id: "a", title: "Listed", jobUrl: "https://jobs.ashbyhq.com/acme/a", isListed: true },
      { id: "b", title: "Hidden", jobUrl: "https://jobs.ashbyhq.com/acme/b", isListed: false },
    ] } }]);
    const jobs = await ashby.listJobs("acme");
    expect(jobs.map((j) => j.title)).toEqual(["Listed"]);
  });

  it("keeps Jooble's exact id from the link (the numeric id overflows JS numbers) and doesn't invent a company", () => {
    const j = normalizeJoobleJob({ title: "Dev", link: "https://jooble.org/jdp/-6656797404315552409", snippet: "&nbsp;...React <b>dev</b>", updated: "2026-11-10T00:00:00.0000000" })!;
    expect(j.externalId).toBe("-6656797404315552409");
    expect(j.companyName).toBe("(company not listed)");
    expect(j.descriptionIsSnippet).toBe(true);
    expect(j.postedAt).toBeNull();
  });

  it("marks Himalayas jobs remote, applies through applicationLink, and keeps expiry", () => {
    const j = normalizeHimalayasJob({
      title: "Backend Dev", companyName: "Lemon", applicationLink: "https://himalayas.app/companies/lemon/jobs/x?utm_source=api",
      guid: "https://himalayas.app/companies/lemon/jobs/x", locationRestrictions: ["India"], expiryDate: 1802517603, pubDate: 1797333603,
      minSalary: null, maxSalary: null, employmentType: "Full Time",
    })!;
    expect(j.workArrangement).toBe("REMOTE");
    expect(j.applyUrl).toContain("utm_source=api");
    expect(j.location).toBe("Remote (India)");
    expect(j.salary).toBeNull();
    expect(j.extra.expiresAt).toBeTruthy();
  });

  it("reads schema.org JobPosting only from what the page states", () => {
    const html = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Data Analyst","datePosted":"2026-12-01","hiringOrganization":{"name":"Zeta","sameAs":"https://zeta.tech"},"jobLocation":{"address":{"addressLocality":"Bengaluru","addressCountry":"IN"}},"employmentType":"FULL_TIME","description":"&lt;p&gt;SQL and Python&lt;/p&gt;"}</script>`;
    const j = parseJsonLdJobPosting(html, "https://zeta.tech/careers/1")!;
    expect(j).toMatchObject({ title: "Data Analyst", companyName: "Zeta", location: "Bengaluru, IN", employmentType: "FULL_TIME", salary: null });
    expect(parseJsonLdJobPosting("<html>no data</html>", "https://x.com")).toBeNull();
  });

  it("converts HTML to readable text", () => {
    expect(htmlToText("<p>A &amp; B</p><ul><li>One</li><li>Two</li></ul>")).toBe("A & B\n\n- One\n- Two");
  });
});

describe("duplicate detection", () => {
  const base = { location: "Bengaluru", listing_url: "", apply_url: "" };
  it("merges the same vacancy across sources and prefers the employer's ATS", () => {
    const groups = dedupeJobs([
      { ...base, id: 2, source: "jooble", external_id: "j1", company_name: "Acme Pvt Ltd", title: "Sr. Frontend Engineer", apply_url: "https://jooble.org/jdp/1", listing_url: "https://jooble.org/jdp/1" },
      { ...base, id: 1, source: "greenhouse", external_id: "acme:1", company_name: "Acme", title: "Senior Frontend Engineer", apply_url: "https://job-boards.greenhouse.io/acme/jobs/1", listing_url: "https://job-boards.greenhouse.io/acme/jobs/1" },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].primary.source).toBe("greenhouse");
    expect(groups[0].duplicates.map((d) => d.id)).toEqual([2]);
  });

  it("never merges two different postings from the same source", () => {
    const groups = dedupeJobs([
      { ...base, id: 1, source: "greenhouse", external_id: "acme:1", company_name: "Acme", title: "Software Engineer", apply_url: "https://a/1", listing_url: "https://a/1" },
      { ...base, id: 2, source: "greenhouse", external_id: "acme:2", company_name: "Acme", title: "Software Engineer", apply_url: "https://a/2", listing_url: "https://a/2" },
    ]);
    expect(groups).toHaveLength(2);
  });

  it("merges by canonical URL even when titles differ, and is order-independent", () => {
    const a = { ...base, id: 1, source: "manual", external_id: "m", company_name: "X", title: "Engineer", apply_url: "https://x.com/jobs/9?utm_source=li", listing_url: "https://x.com/jobs/9?utm_source=li" };
    const b = { ...base, id: 2, source: "lever", external_id: "x:9", company_name: "Y", title: "Eng", apply_url: "https://www.x.com/jobs/9/", listing_url: "https://www.x.com/jobs/9/" };
    expect(dedupeJobs([a, b])).toEqual(dedupeJobs([b, a]));
    expect(dedupeJobs([a, b])).toHaveLength(1);
  });

  it("doesn't merge on an unknown company", () => {
    const j = (id: number) => ({ ...base, id, source: id === 1 ? "jooble" : "himalayas", external_id: String(id), company_name: "(company not listed)", title: "Engineer", apply_url: `https://q/${id}`, listing_url: `https://q/${id}` });
    expect(dedupeJobs([j(1), j(2)])).toHaveLength(2);
  });
});

describe("provider failures", () => {
  it("maps HTTP errors to kinds, retries 5xx, and fails on malformed JSON", async () => {
    mockFetch([{ match: /404/, status: 404, json: {} }, { match: /429/, status: 429, json: {} }, { match: /bad-json/, text: "<html>", contentType: "application/json" }]);
    await expect(fetchJson("https://api.test/404", { provider: "T" })).rejects.toMatchObject({ kind: "NOT_FOUND" });
    await expect(fetchJson("https://api.test/429", { provider: "T" })).rejects.toMatchObject({ kind: "RATE_LIMITED" });
    await expect(fetchJson("https://api.test/bad-json", { provider: "T" })).rejects.toMatchObject({ kind: "INVALID_RESPONSE" });

    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++n < 3 ? new Response("", { status: 503 }) : new Response('{"ok":1}', { status: 200 }))));
    await expect(fetchJson("https://api.test/flaky", { provider: "T", retries: 2 })).resolves.toEqual({ ok: 1 });
    expect(n).toBe(3);
  });

  it("rejects a malformed Greenhouse board response, but skips only a malformed post", async () => {
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob(), { id: "nope" }] } }]);
    expect(await greenhouse.listJobs("acme")).toHaveLength(1);
    mockFetch([{ match: /boards\/acme$/, json: {} }, { match: /boards\/acme\/jobs/, json: { wrong: true } }]);
    await expect(greenhouse.listJobs("acme")).rejects.toBeInstanceOf(ProviderError);
  });

  it("paginates Lever and handles an empty board", async () => {
    const posting = (i: number) => ({ id: `p${i}`, text: `Role ${i}`, hostedUrl: `https://jobs.lever.co/acme/p${i}`, applyUrl: `https://jobs.lever.co/acme/p${i}/apply`, categories: { commitment: "Full-time", location: "Pune" } });
    const calls = mockFetch([
      { match: /skip=0/, json: Array.from({ length: 100 }, (_, i) => posting(i)) },
      { match: /skip=100/, json: [posting(100)] },
    ]);
    expect(await lever.listJobs("acme")).toHaveLength(101);
    expect(calls).toHaveLength(2);
    mockFetch([{ match: /lever/, json: [] }]);
    expect(await lever.listJobs("empty")).toEqual([]);
  });

  it("parses Lever salary ranges and EU boards", async () => {
    const calls = mockFetch([{ match: /api\.eu\.lever\.co/, json: [{ id: "a", text: "Analyst", hostedUrl: "https://jobs.eu.lever.co/x/a", applyUrl: "https://jobs.eu.lever.co/x/a/apply", salaryRange: { min: 50000, max: 60000, currency: "EUR", interval: "per-year-salary" }, workplaceType: "remote" }] }]);
    const [j] = await lever.listJobs("x", "eu");
    expect(calls[0]).toContain("api.eu.lever.co");
    expect(j.salary).toMatchObject({ min: 50000, max: 60000, currency: "EUR" });
    expect(j.workArrangement).toBe("REMOTE");
    expect(lever.parseBoardUrl(new URL("https://jobs.eu.lever.co/x/a"))).toMatchObject({ token: "x", region: "eu", jobId: "a" });
  });
});

describe("board sync and freshness", () => {
  beforeEach(freshDb);

  const board = () => get<JobSourceRow>("SELECT * FROM job_sources WHERE token = 'acme'")!;

  it("registers a valid board token, rejects an invalid one", async () => {
    mockFetch([
      { match: /boards\/acme$/, json: { name: "Acme" } },
      { match: /boards\/acme\/jobs/, json: { jobs: [ghJob()] } },
      { match: /boards\/nope/, status: 404, json: { status: 404, error: "Job not found" } },
    ]);
    expect((await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme")).ok).toBe(true);
    expect(get<{ n: number }>("SELECT COUNT(*) n FROM jobs WHERE status = 'OPEN'")!.n).toBe(1);
    const bad = await registerBoardsFromUrl("https://boards.greenhouse.io/nope");
    expect(bad.ok).toBe(false);
    expect(get("SELECT * FROM job_sources WHERE token = 'nope'")).toBeUndefined();
  });

  it("updates instead of duplicating, and closes jobs removed from the board", async () => {
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob(), ghJob({ id: 102, title: "Designer", absolute_url: "https://job-boards.greenhouse.io/acme/jobs/102" })] } }]);
    await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme");
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob({ title: "Senior Frontend Engineer (React)" })] } }]);
    await syncBoard(board());
    const rows = all<{ title: string; status: string }>("SELECT title, status FROM jobs ORDER BY external_id");
    expect(rows).toEqual([
      { title: "Senior Frontend Engineer (React)", status: "OPEN" },
      { title: "Designer", status: "CLOSED" },
    ]);
  });

  it("does NOT close jobs on a temporary failure or rate limit", async () => {
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob()] } }]);
    await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme");
    mockFetch([{ match: /greenhouse/, status: 503, json: {} }]);
    expect((await syncBoard(board())).ok).toBe(false);
    mockFetch([{ match: /greenhouse/, status: 429, json: {} }]);
    expect((await syncBoard(board())).ok).toBe(false);
    expect(get<{ status: string }>("SELECT status FROM jobs")!.status).toBe("OPEN");
    expect(board().last_error).toMatch(/rate limit/);
  });

  it("marks jobs STALE (not closed) when a whole board disappears", async () => {
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob()] } }]);
    await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme");
    mockFetch([{ match: /greenhouse/, status: 404, json: {} }]);
    await syncBoard(board());
    expect(get<{ status: string }>("SELECT status FROM jobs")!.status).toBe("STALE");
    expect(board().active).toBe(0);
  });

  it("treats an empty board as zero open jobs", async () => {
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [] } }]);
    const r = await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme");
    expect(r.ok).toBe(true);
    expect(r.boards[0].jobs).toBe(0);
  });

  it("expires jobs: unverified for 72h → STALE, past published expiry → CLOSED", async () => {
    mockFetch([{ match: /boards\/acme$/, json: { name: "Acme" } }, { match: /boards\/acme\/jobs/, json: { jobs: [ghJob(), ghJob({ id: 7, absolute_url: "https://job-boards.greenhouse.io/acme/jobs/7" })] } }]);
    await registerBoardsFromUrl("https://job-boards.greenhouse.io/acme");
    run("UPDATE jobs SET last_verified_at = '2026-01-01T00:00:00.000Z' WHERE external_id = 'acme:101'");
    run(`UPDATE jobs SET extra = json_set(extra, '$.expiresAt', '2020-01-01T00:00:00.000Z') WHERE external_id = 'acme:7'`);
    refreshFreshness();
    expect(all("SELECT external_id, status FROM jobs ORDER BY external_id")).toEqual([
      { external_id: "acme:101", status: "STALE" },
      { external_id: "acme:7", status: "CLOSED" },
    ]);
  });
});

describe("URL safety", () => {
  it("only accepts public http(s) URLs", () => {
    for (const bad of ["ftp://x.com/a", "http://localhost:3000", "http://127.0.0.1/", "http://10.0.0.5/x", "http://[::1]/", "http://169.254.169.254/latest", "https://user:pw@x.com", "http://x.com:8080/", "file:///etc/passwd", "nonsense"]) {
      expect(parsePublicUrl(bad), bad).toBeNull();
    }
    expect(parsePublicUrl("https://jobs.lever.co/acme")).not.toBeNull();
  });

  it("classifies private addresses, including IPv4-mapped IPv6", () => {
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    for (const ip of ["10.1.2.3", "192.168.1.1", "172.20.0.1", "127.0.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "100.64.0.1"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });

  it("honours robots.txt for the * group", () => {
    const robots = "User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /careers/private\nAllow: /careers";
    expect(robotsTxtAllows(robots, "/careers")).toBe(true);
    expect(robotsTxtAllows(robots, "/careers/private/x")).toBe(false);
    expect(robotsTxtAllows("User-agent: *\nDisallow: /", "/contact")).toBe(false);
  });
});
