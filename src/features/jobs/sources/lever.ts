import { z } from "zod";
import { fetchJson, ProviderError } from "@/lib/http";
import { findSalaryText, htmlToText } from "@/lib/text";
import { experienceFromTitle, httpUrlOrNull, isoOrNull, toEmploymentType, toWorkArrangement } from "../infer";
import type { BoardProvider, NormalizedJob } from "../types";

// Docs: https://github.com/lever/postings-api. Server-side only (Lever's CORS allows the company's own domains).
// Applying via the API needs the employer's key, so JobReach links to applyUrl.
const BASE = { global: "https://api.lever.co/v0/postings", eu: "https://api.eu.lever.co/v0/postings" };
const PAGE = 100;
const MAX_PAGES = 20;

const LeverPosting = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  categories: z
    .object({
      commitment: z.string().nullish(),
      location: z.string().nullish(),
      team: z.string().nullish(),
      department: z.string().nullish(),
      level: z.string().nullish(),
      allLocations: z.array(z.string()).nullish(),
    })
    .nullish(),
  country: z.string().nullish(),
  createdAt: z.number().nullish(),
  openingPlain: z.string().nullish(),
  descriptionPlain: z.string().nullish(),
  descriptionBodyPlain: z.string().nullish(),
  description: z.string().nullish(),
  lists: z.array(z.object({ text: z.string().nullish(), content: z.string().nullish() })).nullish(),
  additionalPlain: z.string().nullish(),
  hostedUrl: z.string().nullish(),
  applyUrl: z.string().nullish(),
  workplaceType: z.string().nullish(), // on-site | remote | hybrid | unspecified
  salaryRange: z
    .object({ min: z.number().nullish(), max: z.number().nullish(), currency: z.string().nullish(), interval: z.string().nullish() })
    .nullish(),
  salaryDescriptionPlain: z.string().nullish(),
});
type LeverPosting = z.infer<typeof LeverPosting>;

export interface LeverFilters {
  location?: string;
  commitment?: string;
  team?: string;
  department?: string;
  level?: string;
}

export function normalizeLeverPosting(p: LeverPosting, site: string): NormalizedJob | null {
  const hosted = httpUrlOrNull(p.hostedUrl);
  const apply = httpUrlOrNull(p.applyUrl) ?? hosted;
  if (!apply || !hosted) return null;
  const description = [
    p.descriptionPlain || htmlToText(p.description),
    ...(p.lists ?? []).map((l) => `${l.text ?? ""}\n${htmlToText(l.content)}`.trim()),
    p.additionalPlain ?? "",
  ]
    .filter(Boolean)
    .join("\n\n")
    .trim();
  const c = p.categories ?? {};
  const location = c.allLocations?.length ? c.allLocations.join(" · ") : c.location ?? null;
  const salaryText = p.salaryDescriptionPlain?.trim() || findSalaryText(description);
  const hasRange = p.salaryRange && (p.salaryRange.min != null || p.salaryRange.max != null);
  return {
    source: "lever",
    externalId: `${site}:${p.id}`,
    title: p.text.trim(),
    companyName: site,
    companyWebsite: null,
    companyLogo: null,
    location,
    workArrangement: p.workplaceType && p.workplaceType !== "unspecified" ? toWorkArrangement(p.workplaceType) : toWorkArrangement(location),
    employmentType: toEmploymentType(c.commitment, p.text),
    experienceLevel: c.level ?? experienceFromTitle(p.text),
    salary:
      hasRange || salaryText
        ? {
            min: p.salaryRange?.min ?? null,
            max: p.salaryRange?.max ?? null,
            currency: p.salaryRange?.currency ?? null,
            period: p.salaryRange?.interval?.replace(/^per-/, "") ?? null,
            text: salaryText || null,
          }
        : null,
    department: [c.department, c.team].filter(Boolean).join(" · ") || null,
    descriptionText: description,
    descriptionIsSnippet: false,
    applyUrl: apply,
    listingUrl: hosted,
    postedAt: isoOrNull(p.createdAt),
    sourceUpdatedAt: null,
    extra: { site, postingId: p.id, team: c.team ?? null, country: p.country ?? null, workplaceType: p.workplaceType ?? null },
  };
}

export const lever: BoardProvider & {
  listJobsFiltered(site: string, region?: string, filters?: LeverFilters): Promise<NormalizedJob[]>;
} = {
  name: "lever",
  label: "Lever",
  parseBoardUrl(url) {
    const host = url.hostname.toLowerCase();
    const parts = url.pathname.split("/").filter(Boolean);
    const region = host === "jobs.eu.lever.co" || host === "api.eu.lever.co" ? "eu" : "global";
    if (host === "api.lever.co" || host === "api.eu.lever.co") {
      return parts[0] === "v0" && parts[1] === "postings" && parts[2] ? { token: parts[2], region, jobId: parts[3] } : null;
    }
    if (host !== "jobs.lever.co" && host !== "jobs.eu.lever.co") return null;
    if (!parts[0] || !/^[a-z0-9_.-]+$/i.test(parts[0])) return null;
    return { token: parts[0].toLowerCase(), region, jobId: parts[1] && parts[1] !== "apply" ? parts[1] : undefined };
  },
  boardUrl: (site, region) => `https://${region === "eu" ? "jobs.eu.lever.co" : "jobs.lever.co"}/${site}`,
  listJobs(site, region) {
    return this.listJobsFiltered(site, region);
  },
  async listJobsFiltered(site, region = "global", filters = {}) {
    const base = `${BASE[region as keyof typeof BASE] ?? BASE.global}/${encodeURIComponent(site)}`;
    const out: NormalizedJob[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const qs = new URLSearchParams({ mode: "json", skip: String(page * PAGE), limit: String(PAGE) });
      for (const [k, v] of Object.entries(filters)) if (v) qs.set(k, v);
      const data = await fetchJson(`${base}?${qs}`, { provider: "Lever" });
      if (!Array.isArray(data)) throw new ProviderError("Lever returned an unexpected response", "INVALID_RESPONSE");
      for (const raw of data) {
        const parsed = LeverPosting.safeParse(raw);
        const job = parsed.success ? normalizeLeverPosting(parsed.data, site) : null;
        if (job) out.push(job);
      }
      if (data.length < PAGE) break;
    }
    return out;
  },
  async getJob(site, externalId, region = "global") {
    const id = externalId.split(":").pop()!;
    const base = BASE[region as keyof typeof BASE] ?? BASE.global;
    try {
      const data = await fetchJson(`${base}/${encodeURIComponent(site)}/${encodeURIComponent(id)}?mode=json`, { provider: "Lever" });
      const parsed = LeverPosting.safeParse(data);
      if (!parsed.success) throw new ProviderError("Lever returned an unexpected posting", "INVALID_RESPONSE");
      return normalizeLeverPosting(parsed.data, site);
    } catch (e) {
      if (e instanceof ProviderError && (e.kind === "NOT_FOUND" || e.kind === "GONE")) return null;
      throw e;
    }
  },
};
