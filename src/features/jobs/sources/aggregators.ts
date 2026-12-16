import { z } from "zod";
import { fetchJson, ProviderError } from "@/lib/http";
import { htmlToText } from "@/lib/text";
import { experienceFromTitle, httpUrlOrNull, isoOrNull, toEmploymentType, toWorkArrangement } from "../infer";
import type { NormalizedJob, SearchProvider } from "../types";

export const UNKNOWN_COMPANY = "(company not listed)";

// ---------------- Himalayas (remote jobs) ----------------
// Docs: https://himalayas.app/docs/remote-jobs-api. Works without a key; HIMALAYAS_API_KEY raises limits.
// Terms: Apply must use applicationLink, and the UI shows visible "via Himalayas" credit with a link back.

const HimalayasJob = z.object({
  title: z.string().min(1),
  excerpt: z.string().nullish(),
  companyName: z.string().nullish(),
  companySlug: z.string().nullish(),
  companyLogo: z.string().nullish(),
  employmentType: z.string().nullish(),
  minSalary: z.number().nullish(),
  maxSalary: z.number().nullish(),
  salaryPeriod: z.string().nullish(),
  currency: z.string().nullish(),
  seniority: z.union([z.array(z.string()), z.string()]).nullish(),
  locationRestrictions: z.array(z.string()).nullish(),
  categories: z.array(z.string()).nullish(),
  description: z.string().nullish(),
  pubDate: z.number().nullish(),
  expiryDate: z.number().nullish(),
  applicationLink: z.string(),
  guid: z.string().min(1),
});

export function normalizeHimalayasJob(j: z.infer<typeof HimalayasJob>): NormalizedJob | null {
  const apply = httpUrlOrNull(j.applicationLink);
  if (!apply) return null;
  const seniority = Array.isArray(j.seniority) ? j.seniority.join(", ") : j.seniority;
  const restrictions = j.locationRestrictions ?? [];
  const hasSalary = j.minSalary != null || j.maxSalary != null;
  return {
    source: "himalayas",
    externalId: j.guid,
    title: j.title.trim(),
    companyName: j.companyName?.trim() || UNKNOWN_COMPANY,
    companyWebsite: null,
    companyLogo: httpUrlOrNull(j.companyLogo),
    location: restrictions.length ? `Remote (${restrictions.join(", ")})` : "Remote (worldwide)",
    workArrangement: "REMOTE",
    employmentType: toEmploymentType(j.employmentType),
    experienceLevel: seniority || experienceFromTitle(j.title),
    salary: hasSalary ? { min: j.minSalary ?? null, max: j.maxSalary ?? null, currency: j.currency ?? null, period: j.salaryPeriod ?? null, text: null } : null,
    department: null,
    descriptionText: htmlToText(j.description) || j.excerpt || "",
    descriptionIsSnippet: !j.description,
    applyUrl: apply,
    listingUrl: httpUrlOrNull(j.guid) ?? apply,
    postedAt: null, // Himalayas documents pubDate as "last updated"
    sourceUpdatedAt: j.pubDate ? isoOrNull(j.pubDate * 1000) : null,
    extra: {
      companySlug: j.companySlug ?? null,
      expiresAt: j.expiryDate ? isoOrNull(j.expiryDate * 1000) : null,
      locationRestrictions: restrictions,
      attribution: "Himalayas",
    },
  };
}

export const himalayas: SearchProvider = {
  name: "himalayas",
  label: "Himalayas",
  listsOnlyOpenJobs: true,
  cacheMs: 60 * 60 * 1000, // Himalayas caches search for ~1h; polling faster returns the same data
  isConfigured: () => process.env.HIMALAYAS_ENABLED !== "false",
  async search({ q, country }) {
    const key = process.env.HIMALAYAS_API_KEY;
    const qs = new URLSearchParams({ q, page: "1" });
    if (country) qs.set("country", country); // documented filter: only jobs open to people in this country
    const data = await fetchJson(`https://himalayas.app/jobs/api/search?${qs}`, {
      provider: "Himalayas",
      headers: key ? { Authorization: `Bearer ${key}` } : {},
    });
    const top = z.object({ jobs: z.array(z.unknown()) }).safeParse(data);
    if (!top.success) throw new ProviderError("Himalayas returned an unexpected response", "INVALID_RESPONSE");
    return top.data.jobs.flatMap((raw) => {
      const p = HimalayasJob.safeParse(raw);
      const job = p.success ? normalizeHimalayasJob(p.data) : null;
      return job ? [job] : [];
    });
  },
  async verify(job) {
    // Documented liveness check: insert /jobs/api after the domain of the guid. 200 open, 410 closed, 404 gone.
    const url = job.external_id.replace(/^https:\/\/himalayas\.app\//, "https://himalayas.app/jobs/api/");
    if (!url.startsWith("https://himalayas.app/jobs/api/")) return null;
    try {
      await fetchJson(url, { provider: "Himalayas", retries: 1 });
      return true;
    } catch (e) {
      if (e instanceof ProviderError && (e.kind === "GONE" || e.kind === "NOT_FOUND")) return false;
      return null;
    }
  },
};

// ---------------- Jooble (aggregator, needs JOOBLE_API_KEY) ----------------
// API: POST https://jooble.org/api/{key} with {keywords, location, page}. Default quota is 100 requests/day,
// so results are cached for 12h. Jooble returns snippets, not full descriptions, and redirect links.

const JoobleJob = z.object({
  title: z.string().min(1),
  location: z.string().nullish(),
  snippet: z.string().nullish(),
  salary: z.string().nullish(),
  source: z.string().nullish(),
  type: z.string().nullish(),
  link: z.string(),
  company: z.string().nullish(),
  updated: z.string().nullish(),
});

export function normalizeJoobleJob(j: z.infer<typeof JoobleJob>): NormalizedJob | null {
  const link = httpUrlOrNull(j.link);
  if (!link) return null;
  // Jooble's numeric `id` exceeds JS number precision; the id inside the link is exact.
  const id = link.match(/\/jdp\/(-?\d+)/)?.[1] ?? link;
  const location = j.location?.trim() || null;
  const text = htmlToText(j.snippet).replace(/^…\s*|\s*…$/g, "");
  return {
    source: "jooble",
    externalId: id,
    title: htmlToText(j.title),
    companyName: j.company?.trim() || UNKNOWN_COMPANY,
    companyWebsite: null,
    companyLogo: null,
    location,
    workArrangement: toWorkArrangement(location, j.title),
    employmentType: toEmploymentType(j.type, j.title),
    experienceLevel: experienceFromTitle(j.title),
    salary: j.salary?.trim() ? { min: null, max: null, currency: null, period: null, text: j.salary.trim() } : null,
    department: null,
    descriptionText: text,
    descriptionIsSnippet: true,
    applyUrl: link,
    listingUrl: link,
    postedAt: null, // Jooble's `updated` is an update time, not a posting date
    sourceUpdatedAt: isoOrNull(j.updated?.replace(/(\.\d{3})\d+$/, "$1") + "Z"),
    extra: { originalSource: j.source ?? null },
  };
}

export const jooble: SearchProvider = {
  name: "jooble",
  label: "Jooble",
  listsOnlyOpenJobs: false,
  cacheMs: 12 * 60 * 60 * 1000,
  isConfigured: () => !!process.env.JOOBLE_API_KEY,
  async search({ q, location }) {
    const key = process.env.JOOBLE_API_KEY;
    if (!key) throw new ProviderError("Jooble is not configured", "AUTH");
    const data = await fetchJson(`https://jooble.org/api/${encodeURIComponent(key)}`, {
      provider: "Jooble",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywords: q, location: location ?? "", page: "1", ResultOnPage: "30" }),
      retries: 1,
    });
    const top = z.object({ jobs: z.array(z.unknown()) }).safeParse(data);
    if (!top.success) throw new ProviderError("Jooble returned an unexpected response", "INVALID_RESPONSE");
    return top.data.jobs.flatMap((raw) => {
      const p = JoobleJob.safeParse(raw);
      const job = p.success ? normalizeJoobleJob(p.data) : null;
      return job ? [job] : [];
    });
  },
};

export const searchProviders: SearchProvider[] = [himalayas, jooble];
