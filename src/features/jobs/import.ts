import "server-only";
import crypto from "node:crypto";
import { get, nowIso, run } from "@/lib/db";
import { fetchPublicPage, parsePublicUrl, ProviderError } from "@/lib/http";
import { decodeEntities, findSalaryText, hostOf, htmlToText } from "@/lib/text";
import { experienceFromTitle, httpUrlOrNull, isoOrNull, toEmploymentType, toWorkArrangement } from "./infer";
import { upsertJobs } from "./repo";
import { detectBoard, PLATFORM_HOSTS } from "./sources";
import { registerBoardsFromUrl } from "./sync";
import type { NormalizedJob } from "./types";

export interface ImportResult {
  ok: boolean;
  message: string;
  jobId?: number;
  needsDetails?: boolean;
}

/**
 * Adds a job the candidate found elsewhere.
 * - Greenhouse / Lever / Ashby job URL → read through the official API (and register the board)
 * - LinkedIn → never fetched; the candidate types title + company, the URL is kept for applying
 * - other pages → schema.org JobPosting (JSON-LD) if the page publishes it, else the candidate's own details
 */
export async function importJobFromUrl(userId: number, rawUrl: string, details: { title?: string; company?: string }): Promise<ImportResult> {
  const url = parsePublicUrl(rawUrl);
  if (!url) return { ok: false, message: "Enter a full public http(s) job URL." };

  const board = detectBoard(url);
  if (board?.jobId) {
    const reg = await registerBoardsFromUrl(board.provider.boardUrl(board.token, board.region));
    if (!reg.ok) return { ok: false, message: reg.message };
    const row = findBoardJob(board.provider.name, board.token, board.jobId);
    if (row) return { ok: true, message: `Imported from ${board.provider.label}.`, jobId: row.id };
    return { ok: false, message: `${board.provider.label} doesn't list that job any more (it may have closed).` };
  }
  if (board) return { ok: false, message: `That's a whole ${board.provider.label} job board, not one job. Add it under Job sources to follow every opening.` };

  const isLinkedIn = /(^|\.)linkedin\.com$/i.test(url.hostname);
  let job: NormalizedJob | null = null;
  if (!isLinkedIn && !PLATFORM_HOSTS.test(url.hostname)) {
    try {
      const page = await fetchPublicPage(url.toString());
      job = parseJsonLdJobPosting(page.html, page.url);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e; // fall through to manual details
    }
  }

  if (!job) {
    const title = details.title?.trim();
    const company = details.company?.trim();
    if (!title || !company) {
      return {
        ok: false,
        needsDetails: true,
        message: isLinkedIn
          ? "JobReach doesn't read LinkedIn pages. Add the job title and company and we'll keep the link for you to apply on LinkedIn."
          : "This page doesn't publish structured job data. Add the job title and company to save it.",
      };
    }
    job = {
      source: "manual",
      externalId: "",
      title,
      companyName: company,
      companyWebsite: null,
      companyLogo: null,
      location: null,
      workArrangement: "UNKNOWN",
      employmentType: toEmploymentType(title),
      experienceLevel: experienceFromTitle(title),
      salary: null,
      department: null,
      descriptionText: "",
      descriptionIsSnippet: true,
      applyUrl: url.toString(),
      listingUrl: url.toString(),
      postedAt: null,
      sourceUpdatedAt: null,
      extra: { platform: isLinkedIn ? "LinkedIn" : hostOf(url.toString()) },
    };
  }
  // Private to this user: the same URL added by two people is two private records.
  job.externalId = `u${userId}:${crypto.createHash("sha256").update(url.toString()).digest("hex").slice(0, 24)}`;
  const [jobId] = upsertJobs([job], { status: "UNVERIFIED", verified: false, createdByUserId: userId });
  return { ok: true, message: "Job saved.", jobId };
}

function findBoardJob(provider: string, token: string, jobId: string) {
  return get<{ id: number }>("SELECT id FROM jobs WHERE source = ? AND (external_id = ? OR listing_url LIKE ?)", provider, `${token}:${jobId}`, `%${jobId}%`);
}

/** Reads a schema.org JobPosting published by the page itself. Only fields the page states are used. */
export function parseJsonLdJobPosting(html: string, pageUrl: string): NormalizedJob | null {
  const blocks = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) ?? [];
  for (const block of blocks) {
    const body = block.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "");
    let data: unknown;
    try {
      data = JSON.parse(body.trim());
    } catch {
      continue;
    }
    const posting = findPosting(data);
    if (!posting) continue;
    const s = (v: unknown) => (typeof v === "string" ? decodeEntities(v).trim() : null);
    const org = (posting.hiringOrganization ?? {}) as Record<string, unknown>;
    const title = s(posting.title);
    const company = s(org.name);
    if (!title || !company) continue;
    const locs = ([] as unknown[]).concat(posting.jobLocation ?? []).map((l) => {
      const a = ((l as Record<string, unknown>)?.address ?? {}) as Record<string, unknown>;
      return [s(a.addressLocality), s(a.addressRegion), s(a.addressCountry)].filter(Boolean).join(", ");
    });
    const description = htmlToText(s(posting.description));
    const salary = posting.baseSalary as Record<string, unknown> | undefined;
    const sv = (salary?.value ?? {}) as Record<string, unknown>;
    const min = typeof sv.minValue === "number" ? sv.minValue : typeof sv.value === "number" ? sv.value : null;
    const max = typeof sv.maxValue === "number" ? sv.maxValue : null;
    const remote = posting.jobLocationType === "TELECOMMUTE" ? "remote" : null;
    const types = ([] as unknown[]).concat(posting.employmentType ?? []).map(String).join(" ");
    const valid = isoOrNull(posting.validThrough);
    return {
      source: "manual",
      externalId: "",
      title,
      companyName: company,
      companyWebsite: httpUrlOrNull(org.sameAs) ?? httpUrlOrNull(org.url),
      companyLogo: httpUrlOrNull(org.logo),
      location: locs.filter(Boolean).join(" · ") || null,
      workArrangement: toWorkArrangement(remote, locs.join(" ")),
      employmentType: toEmploymentType(types, title),
      experienceLevel: experienceFromTitle(title),
      salary: min != null || max != null ? { min, max, currency: s(salary?.currency), period: s(sv.unitText)?.toLowerCase() ?? null, text: null } : findSalaryText(description) ? { min: null, max: null, currency: null, period: null, text: findSalaryText(description) } : null,
      department: null,
      descriptionText: description,
      descriptionIsSnippet: false,
      applyUrl: pageUrl,
      listingUrl: pageUrl,
      postedAt: isoOrNull(posting.datePosted),
      sourceUpdatedAt: null,
      extra: { platform: hostOf(pageUrl), structuredData: true, ...(valid ? { expiresAt: valid } : {}) },
    };
  }
  return null;
}

function findPosting(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data)) {
    for (const d of data) {
      const p = findPosting(d);
      if (p) return p;
    }
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const o = data as Record<string, unknown>;
  const type = o["@type"];
  if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) return o;
  return o["@graph"] ? findPosting(o["@graph"]) : null;
}

/** Candidate-supplied official website for a company (used by contact discovery). */
export function setCompanyDomain(companyId: number, website: string): { ok: boolean; message: string } {
  const url = parsePublicUrl(website.includes("://") ? website : `https://${website}`);
  const host = url ? hostOf(url.toString()) : null;
  if (!host || PLATFORM_HOSTS.test(host)) return { ok: false, message: "Enter the company's own website, e.g. stripe.com." };
  run("UPDATE companies SET domain = ?, domain_source = ? WHERE id = ?", host, `entered by candidate ${nowIso().slice(0, 10)}`, companyId);
  return { ok: true, message: `Official domain set to ${host}.` };
}
