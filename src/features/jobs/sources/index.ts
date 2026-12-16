import { ashby } from "./ashby";
import { greenhouse } from "./greenhouse";
import { lever } from "./lever";
import type { BoardProvider, BoardProviderName } from "../types";

export const boardProviders: Record<BoardProviderName, BoardProvider> = { greenhouse, lever, ashby };

/** Which ATS board does this URL belong to? */
export function detectBoard(url: URL): { provider: BoardProvider; token: string; region: string; jobId?: string } | null {
  for (const provider of Object.values(boardProviders)) {
    const hit = provider.parseBoardUrl(url);
    if (hit) return { provider, token: hit.token, region: hit.region ?? "global", jobId: hit.jobId };
  }
  return null;
}

/** Board links found inside a company careers page's HTML (links, iframes, embed scripts). */
export function findBoardLinks(html: string): { provider: BoardProvider; token: string; region: string }[] {
  const found = new Map<string, { provider: BoardProvider; token: string; region: string }>();
  const urls = html.match(/https?:\/\/(?:boards|job-boards|boards-api)\.greenhouse\.io\/[^\s"'<>)]+|https?:\/\/jobs(?:\.eu)?\.lever\.co\/[^\s"'<>)]+|https?:\/\/jobs\.ashbyhq\.com\/[^\s"'<>)]+/gi) ?? [];
  for (const raw of urls) {
    let url: URL;
    try {
      url = new URL(raw.replace(/&amp;/g, "&"));
    } catch {
      continue;
    }
    const hit = detectBoard(url);
    if (hit && !["embed", "js", "v1"].includes(hit.token)) found.set(`${hit.provider.name}:${hit.token}`, hit);
  }
  return [...found.values()];
}

/** Hosts that belong to job platforms, not to the employer. Used to avoid mistaking them for a company domain. */
export const PLATFORM_HOSTS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|himalayas\.app|jooble\.org|linkedin\.com|indeed\.[a-z.]+|glassdoor\.[a-z.]+|myworkdayjobs\.com|workable\.com|smartrecruiters\.com|icims\.com|bamboohr\.com|recruitee\.com|naukri\.com|wellfound\.com|ycombinator\.com|google\.com)$/i;
