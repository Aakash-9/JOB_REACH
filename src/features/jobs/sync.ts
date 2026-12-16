import "server-only";
import { all, get, nowIso, run, tx } from "@/lib/db";
import { fetchPublicPage, mapLimit, parsePublicUrl, ProviderError } from "@/lib/http";
import { log } from "@/lib/log";
import { hostOf } from "@/lib/text";
import { getCompany, setJobStatus, upsertCompany, upsertJobs } from "./repo";
import { boardProviders, detectBoard, findBoardLinks, PLATFORM_HOSTS } from "./sources";
import { searchProviders } from "./sources/aggregators";
import { fetchWhoIsHiring } from "./sources/hn";
import type { BoardProvider, BoardProviderName, JobRow } from "./types";

export interface JobSourceRow {
  id: number;
  provider: BoardProviderName;
  token: string;
  region: string;
  company_id: number | null;
  careers_url: string;
  discovered_from: string;
  discovered_at: string;
  last_synced_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  job_count: number;
  active: number;
}

export const BOARD_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface RegisterResult {
  ok: boolean;
  message: string;
  boards: { provider: string; token: string; jobs: number }[];
}

/**
 * Registers ATS boards from a URL the user gives us:
 * - an ATS board/job URL (boards.greenhouse.io/x, jobs.lever.co/x, jobs.ashbyhq.com/x) → that board
 * - a company careers page → any ATS board links found in its HTML (and the page's domain becomes the company's official domain)
 * Every token is verified with a live API call before it is saved. Nothing is guessed.
 */
export async function registerBoardsFromUrl(rawUrl: string, companyName?: string): Promise<RegisterResult> {
  const url = parsePublicUrl(rawUrl);
  if (!url) return { ok: false, message: "Enter a full public http(s) URL.", boards: [] };

  let candidates: { provider: BoardProvider; token: string; region: string }[] = [];
  let officialDomain: string | null = null;
  const direct = detectBoard(url);
  if (direct) {
    candidates = [direct];
  } else {
    if (PLATFORM_HOSTS.test(url.hostname)) {
      return { ok: false, message: "That site isn't a supported public job board (Greenhouse, Lever, Ashby) or a company careers page.", boards: [] };
    }
    let page;
    try {
      page = await fetchPublicPage(url.toString());
    } catch (e) {
      return { ok: false, message: `Couldn't read that page: ${(e as Error).message}`, boards: [] };
    }
    candidates = findBoardLinks(page.html);
    officialDomain = hostOf(page.url);
    if (!candidates.length) {
      return {
        ok: false,
        message: "No Greenhouse, Lever or Ashby board link was found on that page (it may load jobs with JavaScript). Try the board URL itself.",
        boards: [],
      };
    }
  }

  const boards: RegisterResult["boards"] = [];
  const errors: string[] = [];
  for (const c of candidates.slice(0, 5)) {
    try {
      const jobs = await c.provider.listJobs(c.token, c.region); // live verification
      const name = companyName?.trim() || jobs.find((j) => j.companyName !== c.token)?.companyName || prettifyToken(c.token);
      const company = upsertCompany(name, { domain: officialDomain, domainSource: officialDomain ? `careers page ${url}` : undefined });
      const sourceId = tx(() => {
        run(
          `INSERT INTO job_sources (provider, token, region, company_id, careers_url, discovered_from, discovered_at, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)
           ON CONFLICT (provider, token) DO UPDATE SET active = 1, company_id = COALESCE(job_sources.company_id, excluded.company_id)`,
          c.provider.name, c.token, c.region, company?.id ?? null, c.provider.boardUrl(c.token, c.region), url.toString(), nowIso(),
        );
        return get<{ id: number }>("SELECT id FROM job_sources WHERE provider = ? AND token = ?", c.provider.name, c.token)!.id;
      });
      saveSyncResult(get<JobSourceRow>("SELECT * FROM job_sources WHERE id = ?", sourceId)!, jobs);
      boards.push({ provider: c.provider.label, token: c.token, jobs: jobs.length });
    } catch (e) {
      const reason = e instanceof ProviderError && e.kind === "NOT_FOUND" ? "board not found" : (e as Error).message;
      errors.push(`${c.provider.label} "${c.token}": ${reason}`);
    }
  }
  if (!boards.length) return { ok: false, message: `Couldn't verify a board. ${errors.join("; ")}`, boards };
  return {
    ok: true,
    message: `Added ${boards.map((b) => `${b.provider} "${b.token}" (${b.jobs} open jobs)`).join(", ")}${errors.length ? `. Skipped: ${errors.join("; ")}` : ""}.`,
    boards,
  };
}

const prettifyToken = (t: string) => t.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Writes a successful board listing: upsert all jobs as OPEN, close the ones that disappeared. */
function saveSyncResult(source: JobSourceRow, jobs: Awaited<ReturnType<BoardProvider["listJobs"]>>) {
  const company = getCompany(source.company_id);
  const now = nowIso();
  tx(() => {
    const ids = upsertJobs(jobs, {
      jobSourceId: source.id,
      companyId: company?.id ?? null,
      companyName: company?.name,
      status: "OPEN",
      verified: true,
    });
    const keep = new Set(ids);
    const listed = all<{ id: number }>("SELECT id FROM jobs WHERE job_source_id = ? AND status <> 'CLOSED'", source.id);
    for (const { id } of listed) {
      if (!keep.has(id)) setJobStatus(id, "CLOSED", `No longer listed on the ${boardProviders[source.provider].label} board (checked ${now.slice(0, 10)})`, true);
    }
    run(
      "UPDATE job_sources SET last_synced_at = ?, last_success_at = ?, last_error = NULL, job_count = ?, active = 1 WHERE id = ?",
      now, now, jobs.length, source.id,
    );
  });
}

/**
 * Re-reads one board. Failure handling is the important part:
 * - temporary errors / rate limits: record the error, leave every job untouched
 * - board 404: the board is gone; deactivate it and mark its jobs STALE (unverifiable), not CLOSED
 */
export async function syncBoard(source: JobSourceRow): Promise<{ ok: boolean; message: string }> {
  const provider = boardProviders[source.provider];
  try {
    const jobs = await provider.listJobs(source.token, source.region);
    saveSyncResult(source, jobs);
    return { ok: true, message: `${provider.label} "${source.token}": ${jobs.length} open jobs` };
  } catch (e) {
    const err = e instanceof ProviderError ? e : new ProviderError((e as Error).message, "TEMPORARY");
    log.warn("board_sync_failed", { provider: source.provider, token: source.token, kind: err.kind });
    tx(() => {
      run("UPDATE job_sources SET last_synced_at = ?, last_error = ? WHERE id = ?", nowIso(), err.message, source.id);
      if (err.kind === "NOT_FOUND" || err.kind === "GONE") {
        run("UPDATE job_sources SET active = 0 WHERE id = ?", source.id);
        run(
          "UPDATE jobs SET status = 'STALE', status_reason = 'The job board could not be found any more; availability unknown' WHERE job_source_id = ? AND status <> 'CLOSED'",
          source.id,
        );
      }
    });
    return { ok: false, message: `${provider.label} "${source.token}": ${err.message}` };
  }
}

/** Syncs boards whose data is older than the sync interval (bounded, so a search never waits on dozens of boards). */
export async function syncDueBoards(max = 12) {
  const due = all<JobSourceRow>(
    "SELECT * FROM job_sources WHERE active = 1 AND (last_synced_at IS NULL OR last_synced_at < ?) ORDER BY last_synced_at IS NOT NULL, last_synced_at LIMIT ?",
    new Date(Date.now() - BOARD_SYNC_INTERVAL_MS).toISOString(), max,
  );
  return mapLimit(due, 4, syncBoard);
}

export const listBoards = () =>
  all<JobSourceRow & { company_name: string | null }>(
    "SELECT s.*, c.name AS company_name FROM job_sources s LEFT JOIN companies c ON c.id = s.company_id ORDER BY s.active DESC, c.name",
  );

/**
 * Re-checks one job with its source right now.
 * Only a definite "gone" from the source closes a job; an error leaves the status alone.
 */
export async function verifyJob(job: JobRow): Promise<{ status: string; message: string }> {
  try {
    if (job.job_source_id) {
      const source = get<JobSourceRow>("SELECT * FROM job_sources WHERE id = ?", job.job_source_id);
      if (!source) return { status: job.status, message: "The board for this job is no longer registered." };
      const provider = boardProviders[source.provider];
      if (provider.getJob) {
        const fresh = await provider.getJob(source.token, job.external_id, source.region);
        if (!fresh) {
          setJobStatus(job.id, "CLOSED", `${provider.label} reports this job no longer exists`, true);
          return { status: "CLOSED", message: `${provider.label} says this job is no longer posted.` };
        }
        const company = getCompany(source.company_id);
        upsertJobs([fresh], { jobSourceId: source.id, companyId: company?.id, companyName: company?.name, status: "OPEN", verified: true });
        return { status: "OPEN", message: `Confirmed open on ${provider.label} just now.` };
      }
      const r = await syncBoard(source); // Ashby: no single-job endpoint, re-read the board
      const after = get<JobRow>("SELECT status FROM jobs WHERE id = ?", job.id)!;
      return { status: after.status, message: r.ok ? (after.status === "OPEN" ? "Confirmed open just now." : "No longer on the board.") : r.message };
    }
    const sp = searchProviders.find((p) => p.name === job.source);
    if (sp?.verify) {
      const open = await sp.verify(job);
      if (open === true) {
        setJobStatus(job.id, "OPEN", null, true);
        return { status: "OPEN", message: `Confirmed open on ${sp.label} just now.` };
      }
      if (open === false) {
        setJobStatus(job.id, "CLOSED", `${sp.label} reports this job is closed`, true);
        return { status: "CLOSED", message: `${sp.label} says this job is closed.` };
      }
      return { status: job.status, message: `${sp.label} couldn't be reached; status unchanged.` };
    }
    return { status: job.status, message: "This source offers no way to verify a single job. Check the original listing." };
  } catch (e) {
    return { status: job.status, message: `Couldn't verify right now (${(e as Error).message}). Status unchanged.` };
  }
}

/**
 * Refreshes this month's HN "Who is hiring?" posts (at most every 6 hours). Posts no longer in the current
 * thread become STALE. A failed fetch changes nothing. Returns the ids of the current posts.
 */
export async function syncHackerNews(): Promise<{ ok: boolean; ids: number[]; message: string }> {
  const cached = get<{ job_ids: string; fetched_at: string }>("SELECT job_ids, fetched_at FROM search_cache WHERE cache_key = 'hn:thread'");
  if (cached && Date.now() - Date.parse(cached.fetched_at) < BOARD_SYNC_INTERVAL_MS) {
    return { ok: true, ids: JSON.parse(cached.job_ids) as number[], message: "cached" };
  }
  try {
    const { threadTitle, jobs } = await fetchWhoIsHiring();
    const ids = upsertJobs(jobs, { status: "OPEN", verified: true });
    tx(() => {
      if (ids.length) {
        run(`UPDATE jobs SET status = 'STALE', status_reason = 'Not in the current HN Who is hiring thread' WHERE source = 'hn' AND id NOT IN (${ids.join(",")})`);
      }
      run(
        "INSERT INTO search_cache (cache_key, job_ids, fetched_at) VALUES ('hn:thread', ?, ?) ON CONFLICT (cache_key) DO UPDATE SET job_ids = excluded.job_ids, fetched_at = excluded.fetched_at",
        JSON.stringify(ids), nowIso(),
      );
    });
    return { ok: true, ids, message: `${ids.length} posts from "${threadTitle}"` };
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    log.warn("hn_sync_failed", { kind: e.kind });
    return { ok: false, ids: cached ? (JSON.parse(cached.job_ids) as number[]) : [], message: `Hacker News is unavailable right now (${e.message}).` };
  }
}
