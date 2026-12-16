import { z } from "zod";
import { fetchJson, ProviderError } from "@/lib/http";
import { findSalaryText, htmlToText } from "@/lib/text";
import { experienceFromTitle, httpUrlOrNull, isoOrNull, toEmploymentType, toWorkArrangement } from "../infer";
import type { BoardProvider, NormalizedJob } from "../types";

// Docs: https://developers.greenhouse.io/job-board.html (public GETs, no key). Submitting applications needs the
// employer's key, so JobReach only links out to absolute_url.
const API = "https://boards-api.greenhouse.io/v1/boards";

const GhJob = z.object({
  id: z.number(),
  internal_job_id: z.number().nullish(), // null for prospect posts
  title: z.string().min(1),
  updated_at: z.string().nullish(),
  first_published: z.string().nullish(),
  requisition_id: z.string().nullish(),
  location: z.object({ name: z.string().nullish() }).nullish(),
  absolute_url: z.string(),
  language: z.string().nullish(),
  company_name: z.string().nullish(),
  metadata: z
    .array(z.object({ name: z.string().nullish(), value: z.unknown() }))
    .nullish(),
  content: z.string().nullish(),
  departments: z.array(z.object({ name: z.string().nullish() })).nullish(),
  offices: z.array(z.object({ name: z.string().nullish() })).nullish(),
  questions: z
    .array(z.object({ label: z.string().nullish(), required: z.boolean().nullish() }))
    .nullish(),
});
type GhJob = z.infer<typeof GhJob>;

const metaValue = (job: GhJob, re: RegExp): string | null => {
  const m = job.metadata?.find((x) => x.name && re.test(x.name));
  if (!m || m.value == null) return null;
  return Array.isArray(m.value) ? m.value.join(", ") : String(m.value);
};

export function normalizeGreenhouseJob(job: GhJob, token: string, boardName: string | null): NormalizedJob | null {
  const url = httpUrlOrNull(job.absolute_url);
  if (!url) return null; // no way to apply = not useful
  const text = htmlToText(job.content);
  const location = job.location?.name?.trim() || job.offices?.map((o) => o.name).filter(Boolean).join(", ") || null;
  const salaryText = findSalaryText(text);
  const questions = job.questions?.map((q) => q.label).filter((l): l is string => !!l);
  return {
    source: "greenhouse",
    externalId: `${token}:${job.id}`,
    title: job.title.trim(),
    companyName: job.company_name?.trim() || boardName || token,
    companyWebsite: null,
    companyLogo: null,
    location,
    workArrangement: toWorkArrangement(metaValue(job, /location type|workplace|remote/i), location),
    employmentType: toEmploymentType(metaValue(job, /employment type|job type|commitment/i), job.title),
    experienceLevel: metaValue(job, /seniority|level|experience/i) ?? experienceFromTitle(job.title),
    salary: salaryText ? { min: null, max: null, currency: null, period: null, text: salaryText } : null,
    department: job.departments?.map((d) => d.name).filter(Boolean).join(", ") || null,
    descriptionText: text,
    descriptionIsSnippet: false,
    applyUrl: url,
    listingUrl: url,
    postedAt: isoOrNull(job.first_published),
    sourceUpdatedAt: isoOrNull(job.updated_at),
    extra: {
      boardToken: token,
      jobPostId: job.id,
      internalJobId: job.internal_job_id ?? null,
      prospect: job.internal_job_id == null,
      requisitionId: job.requisition_id ?? null,
      language: job.language ?? null,
      ...(questions ? { applicationQuestions: questions.slice(0, 40) } : {}),
    },
  };
}

function parseJobs(data: unknown, token: string, boardName: string | null): NormalizedJob[] {
  const top = z.object({ jobs: z.array(z.unknown()) }).safeParse(data);
  if (!top.success) throw new ProviderError("Greenhouse returned an unexpected response", "INVALID_RESPONSE");
  const out: NormalizedJob[] = [];
  for (const raw of top.data.jobs) {
    const parsed = GhJob.safeParse(raw);
    if (!parsed.success) continue; // skip one malformed post, keep the rest
    const job = normalizeGreenhouseJob(parsed.data, token, boardName);
    if (job) out.push(job);
  }
  return out;
}

export const greenhouse: BoardProvider = {
  name: "greenhouse",
  label: "Greenhouse",
  parseBoardUrl(url) {
    const host = url.hostname.toLowerCase();
    const parts = url.pathname.split("/").filter(Boolean);
    if (host === "boards-api.greenhouse.io" && parts[0] === "v1" && parts[1] === "boards" && parts[2]) return { token: parts[2], jobId: parts[4] };
    if (host !== "boards.greenhouse.io" && host !== "job-boards.greenhouse.io") return null;
    const forParam = url.searchParams.get("for"); // embed URLs: /embed/job_board?for=token
    if (parts[0] === "embed" && forParam) return { token: forParam, jobId: url.searchParams.get("token") ?? undefined };
    if (!parts[0] || !/^[a-z0-9_-]+$/i.test(parts[0])) return null;
    return { token: parts[0].toLowerCase(), jobId: parts[1] === "jobs" ? parts[2] : undefined };
  },
  boardUrl: (token) => `https://job-boards.greenhouse.io/${token}`,
  async listJobs(token) {
    const t = encodeURIComponent(token);
    const [board, jobs] = await Promise.all([
      fetchJson(`${API}/${t}`, { provider: "Greenhouse" }).catch((e) => {
        if (e instanceof ProviderError && e.kind === "NOT_FOUND") throw e;
        return null; // board name is cosmetic
      }),
      fetchJson(`${API}/${t}/jobs?content=true`, { provider: "Greenhouse" }),
    ]);
    const name = z.object({ name: z.string() }).safeParse(board);
    return parseJobs(jobs, token, name.success ? name.data.name : null);
  },
  async getJob(token, externalId) {
    const id = externalId.split(":").pop()!;
    try {
      const data = await fetchJson(`${API}/${encodeURIComponent(token)}/jobs/${encodeURIComponent(id)}?questions=true`, { provider: "Greenhouse" });
      const parsed = GhJob.safeParse(data);
      if (!parsed.success) throw new ProviderError("Greenhouse returned an unexpected job", "INVALID_RESPONSE");
      return normalizeGreenhouseJob(parsed.data, token, null);
    } catch (e) {
      if (e instanceof ProviderError && (e.kind === "NOT_FOUND" || e.kind === "GONE")) return null;
      throw e;
    }
  },
};
