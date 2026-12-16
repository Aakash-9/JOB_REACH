import { z } from "zod";
import { fetchJson, ProviderError } from "@/lib/http";
import { htmlToText } from "@/lib/text";
import { experienceFromTitle, httpUrlOrNull, isoOrNull, toEmploymentType, toWorkArrangement } from "../infer";
import type { BoardProvider, NormalizedJob } from "../types";

// Docs: Ashby Job Postings API: GET https://api.ashbyhq.com/posting-api/job-board/{JOB_BOARD_NAME}?includeCompensation=true
// No single-job endpoint, so a job is verified by re-reading its board.
const API = "https://api.ashbyhq.com/posting-api/job-board";

const Component = z.object({
  compensationType: z.string().nullish(),
  interval: z.string().nullish(),
  currencyCode: z.string().nullish(),
  minValue: z.number().nullish(),
  maxValue: z.number().nullish(),
});

const AshbyJob = z.object({
  id: z.string().nullish(),
  title: z.string().min(1),
  location: z.string().nullish(),
  secondaryLocations: z.array(z.object({ location: z.string().nullish() })).nullish(),
  department: z.string().nullish(),
  team: z.string().nullish(),
  isListed: z.boolean().nullish(),
  isRemote: z.boolean().nullish(),
  workplaceType: z.string().nullish(), // OnSite | Remote | Hybrid
  descriptionHtml: z.string().nullish(),
  descriptionPlain: z.string().nullish(),
  publishedAt: z.string().nullish(),
  employmentType: z.string().nullish(), // FullTime | PartTime | Intern | Contract | Temporary
  jobUrl: z.string(),
  applyUrl: z.string().nullish(),
  compensation: z
    .object({
      scrapeableCompensationSalarySummary: z.string().nullish(),
      compensationTierSummary: z.string().nullish(),
      summaryComponents: z.array(Component).nullish(),
    })
    .nullish(),
});
type AshbyJob = z.infer<typeof AshbyJob>;

export function normalizeAshbyJob(j: AshbyJob, board: string): NormalizedJob | null {
  const jobUrl = httpUrlOrNull(j.jobUrl);
  if (!jobUrl) return null;
  const salaryPart = j.compensation?.summaryComponents?.find((c) => c.compensationType === "Salary");
  const salaryText = j.compensation?.scrapeableCompensationSalarySummary ?? null;
  const locations = [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)].filter(Boolean) as string[];
  return {
    source: "ashby",
    externalId: `${board}:${j.id ?? jobUrl}`,
    title: j.title.trim(),
    companyName: board,
    companyWebsite: null,
    companyLogo: null,
    location: locations.join(" · ") || null,
    workArrangement: toWorkArrangement(j.workplaceType?.replace("OnSite", "on-site")),
    employmentType: toEmploymentType(j.employmentType, j.title),
    experienceLevel: experienceFromTitle(j.title),
    salary:
      salaryPart || salaryText
        ? {
            min: salaryPart?.minValue ?? null,
            max: salaryPart?.maxValue ?? null,
            currency: salaryPart?.currencyCode ?? null,
            period: salaryPart?.interval?.replace(/^1\s+/, "").toLowerCase() ?? null,
            text: salaryText,
          }
        : null,
    department: [j.department, j.team].filter(Boolean).join(" · ") || null,
    descriptionText: j.descriptionPlain?.trim() || htmlToText(j.descriptionHtml),
    descriptionIsSnippet: false,
    applyUrl: httpUrlOrNull(j.applyUrl) ?? jobUrl,
    listingUrl: jobUrl,
    postedAt: null, // Ashby's publishedAt is "last published", not the original posting date
    sourceUpdatedAt: isoOrNull(j.publishedAt),
    extra: { board, team: j.team ?? null, compensationSummary: j.compensation?.compensationTierSummary ?? null },
  };
}

export const ashby: BoardProvider = {
  name: "ashby",
  label: "Ashby",
  parseBoardUrl(url) {
    const host = url.hostname.toLowerCase();
    const parts = url.pathname.split("/").filter(Boolean);
    if (host === "api.ashbyhq.com") return parts[0] === "posting-api" && parts[1] === "job-board" && parts[2] ? { token: parts[2] } : null;
    if (host !== "jobs.ashbyhq.com" || !parts[0]) return null;
    return { token: decodeURIComponent(parts[0]), jobId: parts[1] };
  },
  boardUrl: (board) => `https://jobs.ashbyhq.com/${encodeURIComponent(board)}`,
  async listJobs(board) {
    const data = await fetchJson(`${API}/${encodeURIComponent(board)}?includeCompensation=true`, { provider: "Ashby", timeoutMs: 25_000 });
    const top = z.object({ jobs: z.array(z.unknown()) }).safeParse(data);
    if (!top.success) throw new ProviderError("Ashby returned an unexpected response", "INVALID_RESPONSE");
    const out: NormalizedJob[] = [];
    for (const raw of top.data.jobs) {
      const parsed = AshbyJob.safeParse(raw);
      if (!parsed.success || parsed.data.isListed === false) continue; // unlisted = direct-link only, per Ashby docs
      const job = normalizeAshbyJob(parsed.data, board);
      if (job) out.push(job);
    }
    return out;
  },
};
