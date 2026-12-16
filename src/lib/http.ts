import dns from "node:dns/promises";
import net from "node:net";
import { log } from "./log";

export type ProviderErrorKind = "NOT_FOUND" | "GONE" | "RATE_LIMITED" | "AUTH" | "TEMPORARY" | "INVALID_RESPONSE" | "BLOCKED";

/** A provider call failed. `kind` says whether the failure says anything about the data (NOT_FOUND/GONE) or not. */
export class ProviderError extends Error {
  constructor(
    message: string,
    public kind: ProviderErrorKind,
    public status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

const UA = "JobReach/0.1 (local prototype; job discovery)";

interface FetchOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** Retries for timeouts/5xx. Only for idempotent requests. */
  retries?: number;
  provider: string;
}

/** Fetch JSON from a known provider API with timeout + bounded retries. Throws ProviderError. */
export async function fetchJson(url: string, opts: FetchOptions): Promise<unknown> {
  const { retries = 2, timeoutMs = 15_000, provider } = opts;
  let lastErr: ProviderError | undefined;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(400 * 2 ** (attempt - 1));
    let res: Response;
    try {
      res = await fetch(url, {
        method: opts.method ?? "GET",
        headers: { "User-Agent": UA, Accept: "application/json", ...opts.headers },
        body: opts.body,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      lastErr = new ProviderError(`${provider} did not respond (${(e as Error).name})`, "TEMPORARY");
      continue;
    }
    if (res.ok) {
      try {
        return await res.json();
      } catch {
        throw new ProviderError(`${provider} returned a response that is not valid JSON`, "INVALID_RESPONSE", res.status);
      }
    }
    await res.body?.cancel();
    if (res.status === 404) throw new ProviderError(`${provider}: not found`, "NOT_FOUND", 404);
    if (res.status === 410) throw new ProviderError(`${provider}: no longer available`, "GONE", 410);
    if (res.status === 401 || res.status === 403) throw new ProviderError(`${provider}: access denied (check the API key)`, "AUTH", res.status);
    if (res.status === 429) throw new ProviderError(`${provider}: rate limit reached, try again later`, "RATE_LIMITED", 429);
    lastErr = new ProviderError(`${provider} error (HTTP ${res.status})`, "TEMPORARY", res.status);
    if (res.status < 500) break; // other 4xx won't improve with a retry
  }
  log.warn("provider_request_failed", { provider, kind: lastErr?.kind, status: lastErr?.status });
  throw lastErr!;
}

// ---------- SSRF-safe fetching of user-supplied / third-party pages ----------

const blocked = new net.BlockList();
for (const [addr, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) blocked.addSubnet(addr, prefix, "ipv4");
for (const [addr, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const)
  blocked.addSubnet(addr, prefix, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return isPublicAddress(mapped[1]);
  const family = net.isIP(ip);
  if (family === 0) return false;
  return !blocked.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/** Parses and checks a URL a user (or a page) gave us. Returns null if it's not a plain public http(s) URL. */
export function parsePublicUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "80" && url.port !== "443") return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || host === "localhost") return null;
  if (net.isIP(host.replace(/^\[|\]$/g, "")) && !isPublicAddress(host.replace(/^\[|\]$/g, ""))) return null;
  return url;
}

async function assertPublicHost(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (!isPublicAddress(host)) throw new ProviderError("That address is not allowed", "BLOCKED");
    return;
  }
  let addrs: { address: string }[];
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch {
    throw new ProviderError(`Could not resolve ${host}`, "NOT_FOUND");
  }
  if (addrs.length === 0 || addrs.some((a) => !isPublicAddress(a.address))) {
    throw new ProviderError("That address is not allowed", "BLOCKED");
  }
}

/**
 * Fetches an HTML/text page from the public internet: http(s) only, public IPs only (checked on every redirect),
 * 3 redirects max, 2 MB max, 10 s timeout.
 * ponytail: DNS is checked before fetch, not pinned, so a DNS-rebinding race is still possible; pin the IP via a custom dispatcher if this ever runs multi-tenant.
 */
export async function fetchPublicPage(rawUrl: string, { timeoutMs = 10_000, maxBytes = 2_000_000 } = {}): Promise<{ url: string; html: string }> {
  let url = parsePublicUrl(rawUrl);
  if (!url) throw new ProviderError("Not a valid public http(s) URL", "BLOCKED");
  for (let hop = 0; hop <= 3; hop++) {
    await assertPublicHost(url);
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: "manual",
        headers: { "User-Agent": UA, Accept: "text/html,text/plain;q=0.9" },
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      throw new ProviderError(`${url.hostname} did not respond (${(e as Error).name})`, "TEMPORARY");
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const next = parsePublicUrl(new URL(res.headers.get("location") ?? "", url).toString());
      if (!next) throw new ProviderError("Redirected to a URL that is not allowed", "BLOCKED");
      url = next;
      continue;
    }
    if (res.status === 404 || res.status === 410) throw new ProviderError(`${url.hostname}: page not found`, "NOT_FOUND", res.status);
    if (res.status === 401 || res.status === 403) throw new ProviderError(`${url.hostname} refused automated access`, "AUTH", res.status);
    if (res.status === 429) throw new ProviderError(`${url.hostname}: rate limited`, "RATE_LIMITED", 429);
    if (!res.ok) throw new ProviderError(`${url.hostname} returned HTTP ${res.status}`, "TEMPORARY", res.status);
    const type = res.headers.get("content-type") ?? "";
    if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) {
      await res.body?.cancel();
      throw new ProviderError("The page is not HTML", "INVALID_RESPONSE");
    }
    return { url: url.toString(), html: await readCapped(res, maxBytes) };
  }
  throw new ProviderError("Too many redirects", "BLOCKED");
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      break; // keep what we have; a truncated page is still useful
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Minimal robots.txt check for the `*` group. Missing/unreadable robots.txt = allowed. */
export async function robotsAllows(url: URL): Promise<boolean> {
  try {
    const { html } = await fetchPublicPage(`${url.protocol}//${url.host}/robots.txt`, { timeoutMs: 5000, maxBytes: 200_000 });
    return robotsTxtAllows(html, url.pathname);
  } catch {
    return true;
  }
}

export function robotsTxtAllows(robots: string, path: string): boolean {
  let applies = false;
  let inGroupHeader = false;
  const disallow: string[] = [];
  const allow: string[] = [];
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, key, value] = m;
    const k = key.toLowerCase();
    if (k === "user-agent") {
      if (!inGroupHeader) applies = false;
      inGroupHeader = true;
      if (value.trim() === "*") applies = true;
      continue;
    }
    inGroupHeader = false;
    if (!applies) continue;
    if (k === "disallow" && value) disallow.push(value.trim());
    if (k === "allow" && value) allow.push(value.trim());
  }
  const longest = (rules: string[]) => Math.max(-1, ...rules.filter((r) => path.startsWith(r.replace(/\*.*$/, ""))).map((r) => r.length));
  return longest(allow) >= longest(disallow);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs tasks with bounded concurrency. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}
