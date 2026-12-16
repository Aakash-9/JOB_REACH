import { canonicalUrl, companyKey, normalizeKey, titleKey } from "@/lib/text";
import { UNKNOWN_COMPANY } from "./sources/aggregators";

export interface DedupeInput {
  id: number;
  source: string;
  external_id: string;
  company_name: string;
  title: string;
  location: string | null;
  apply_url: string;
  listing_url: string;
}

/** Employer ATS first: it's the original. Aggregators last. */
const SOURCE_RANK: Record<string, number> = { greenhouse: 0, lever: 0, ashby: 0, manual: 1, hn: 1, himalayas: 2, jooble: 3 };

/**
 * Groups listings of the same vacancy across sources. Deterministic: same input (any order) → same groups.
 * Two listings merge when they share a canonical apply/listing URL, or the same company + title + location.
 * Two listings from the SAME source with different ids are never merged: the source says they're different vacancies.
 */
export function dedupeJobs<T extends DedupeInput>(jobs: T[]): { primary: T; duplicates: T[] }[] {
  const sorted = [...jobs].sort((a, b) => a.id - b.id);
  const parent = sorted.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const sources = sorted.map((j) => new Set([j.source]));

  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    // same source inside both groups → different vacancies at that source; don't merge
    for (const s of sources[rb]) if (sources[ra].has(s)) return;
    const [keep, drop] = ra < rb ? [ra, rb] : [rb, ra];
    parent[drop] = keep;
    for (const s of sources[drop]) sources[keep].add(s);
  };

  const byKey = new Map<string, number>();
  sorted.forEach((job, i) => {
    for (const key of dedupeKeys(job)) {
      const seen = byKey.get(key);
      if (seen === undefined) byKey.set(key, i);
      else union(seen, i);
    }
  });

  const groups = new Map<number, T[]>();
  sorted.forEach((job, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), job]);
  });

  return [...groups.values()].map((members) => {
    const ordered = [...members].sort((a, b) => (SOURCE_RANK[a.source] ?? 9) - (SOURCE_RANK[b.source] ?? 9) || a.id - b.id);
    return { primary: ordered[0], duplicates: ordered.slice(1) };
  });
}

export function dedupeKeys(job: DedupeInput): string[] {
  const keys: string[] = [];
  for (const u of [job.apply_url, job.listing_url]) {
    const c = canonicalUrl(u);
    if (c) keys.push(`url:${c}`);
  }
  const company = job.company_name === UNKNOWN_COMPANY ? "" : companyKey(job.company_name);
  if (company) keys.push(`ctl:${company}|${titleKey(job.title)}|${normalizeKey(job.location)}`);
  return [...new Set(keys)];
}
