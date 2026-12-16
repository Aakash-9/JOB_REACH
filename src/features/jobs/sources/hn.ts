import { z } from "zod";
import { fetchJson, ProviderError } from "@/lib/http";
import { findSalaryText, htmlToText } from "@/lib/text";
import { experienceFromTitle, isoOrNull, toEmploymentType, toWorkArrangement } from "../infer";
import type { NormalizedJob } from "../types";
import { PLATFORM_HOSTS } from ".";

// Hacker News "Ask HN: Who is hiring?" — a monthly thread where people at the hiring company post roles,
// often with their own email. Read through the public HN Algolia API (no key). Posts are written by the
// poster; we only parse them. https://hn.algolia.com/api

const API = "https://hn.algolia.com/api/v1";

const Comment = z.object({
  id: z.number(),
  author: z.string().nullish(),
  created_at: z.string().nullish(),
  text: z.string().nullish(),
});
const Thread = z.object({ id: z.number(), title: z.string().nullish(), created_at: z.string().nullish(), children: z.array(z.unknown()) });

/** "jane [at] acme [dot] com" → "jane@acme.com". Decodes what the poster wrote; never invents an address. */
export function deobfuscateEmails(text: string): string {
  const at = String.raw`\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\}|<\s*at\s*>)\s*`;
  const dot = String.raw`\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\}|<\s*dot\s*>)\s*`;
  const re = new RegExp(String.raw`([\w.+-]+)${at}([\w-]+(?:(?:${dot}|\.)[\w-]+)+)`, "gi");
  return text.replace(re, (_, local: string, domain: string) => `${local}@${domain.replace(new RegExp(dot, "gi"), ".")}`);
}

const ROLE_RE = /\b(engineer|engineering|developer|designer|scientist|manager|lead|architect|analyst|founding|head of|director|devops|sre|researcher|intern|recruiter|writer|qa|full[- ]?stack|front[- ]?end|back[- ]?end|ml|ai|product|marketing|sales|roles|positions)\b/i;
const PLACE_RE = /\b(remote|onsite|on-site|hybrid|in[- ]person|worldwide|anywhere|us|usa|uk|eu|europe|canada|india|apac|emea|nyc|sf|bay area|london|berlin|amsterdam|paris|toronto|bangalore|bengaluru|singapore|[A-Z][a-z]+,\s*[A-Z]{2})\b/i;

/** One top-level comment → a job, when it follows the thread's "Company | Role | Location | ..." convention. */
export function parseHnPost(raw: unknown, thread: { id: number; title: string | null }): NormalizedJob | null {
  const c = Comment.safeParse(raw);
  if (!c.success || !c.data.text) return null;
  const urls = [...c.data.text.matchAll(/href="([^"]+)"/g)].map((m) => htmlToText(m[1]));
  const text = deobfuscateEmails(htmlToText(c.data.text));
  const header = text.split("\n")[0].trim();
  const parts = header.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || text.length < 120) return null;
  // Posters edit their comment when the role is filled; treat that as closed.
  const opening = text.slice(0, 200);
  if (/applications? (are |now )?closed|(position|role)s? (has been |have been |is |are )?filled|no longer hiring|[[(]closed[\])]/i.test(opening) || /\b(CLOSED|FILLED)\b/.test(opening)) return null;

  const company = parts[0].replace(/\s*\(.*$/, "").replace(/https?:\/\/\S+/g, "").trim();
  if (!company || company.length > 60) return null;
  const rest = parts.slice(1).filter((p) => !/^(https?:\/\/|www\.)\S+$/i.test(p));
  const role = rest.find((p) => ROLE_RE.test(p) && !PLACE_RE.test(p)) ?? rest.find((p) => ROLE_RE.test(p));
  const places = rest.filter((p) => p !== role && PLACE_RE.test(p) && !/https?:\/\//.test(p));
  const title = role && role.length <= 120 ? role : "Open roles (see post)";

  const commentUrl = `https://news.ycombinator.com/item?id=${c.data.id}`;
  const isPlatform = (u: string) => { try { return PLATFORM_HOSTS.test(new URL(u).hostname); } catch { return true; } };
  const web = urls.filter((u) => /^https?:\/\//.test(u) && !/news\.ycombinator\.com/.test(u));
  const applyUrl = web.find((u) => /job|career|apply|greenhouse|lever|ashby|workable|recruitee/i.test(u)) ?? web[0] ?? commentUrl;
  const companySite = web.find((u) => !isPlatform(u) && !/github\.com|linkedin\.com|twitter\.com|x\.com|youtube\.com/i.test(u)) ?? null;
  const salaryText = findSalaryText(header);

  return {
    source: "hn",
    externalId: String(c.data.id),
    title,
    companyName: company,
    companyWebsite: companySite ? new URL(companySite).origin : null,
    companyLogo: null,
    location: places.join(" · ") || null,
    workArrangement: toWorkArrangement(places.join(" "), header),
    employmentType: toEmploymentType(header),
    experienceLevel: experienceFromTitle(title),
    salary: salaryText ? { min: null, max: null, currency: null, period: null, text: salaryText } : null,
    department: null,
    descriptionText: text,
    descriptionIsSnippet: false,
    applyUrl,
    listingUrl: commentUrl,
    postedAt: isoOrNull(c.data.created_at),
    sourceUpdatedAt: null,
    extra: { hnAuthor: c.data.author ?? null, thread: thread.title, threadId: thread.id, attribution: "Hacker News" },
  };
}

/** The current month's "Who is hiring?" thread, parsed. */
export async function fetchWhoIsHiring(): Promise<{ threadTitle: string; jobs: NormalizedJob[] }> {
  const list = await fetchJson(`${API}/search_by_date?tags=story,author_whoishiring&hitsPerPage=6`, { provider: "Hacker News" });
  const hits = z.object({ hits: z.array(z.object({ objectID: z.string(), title: z.string().nullish() })) }).safeParse(list);
  if (!hits.success) throw new ProviderError("Hacker News returned an unexpected response", "INVALID_RESPONSE");
  const story = hits.data.hits.find((h) => /who is hiring/i.test(h.title ?? ""));
  if (!story) throw new ProviderError("No current 'Who is hiring?' thread found", "NOT_FOUND");
  const data = await fetchJson(`${API}/items/${encodeURIComponent(story.objectID)}`, { provider: "Hacker News", timeoutMs: 30_000 });
  const t = Thread.safeParse(data);
  if (!t.success) throw new ProviderError("Hacker News returned an unexpected thread", "INVALID_RESPONSE");
  const thread = { id: t.data.id, title: t.data.title ?? null };
  return { threadTitle: thread.title ?? "Who is hiring?", jobs: t.data.children.flatMap((ch) => parseHnPost(ch, thread) ?? []) };
}
