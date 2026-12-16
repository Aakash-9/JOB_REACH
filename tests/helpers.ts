import { vi } from "vitest";
import { nowIso, resetDbForTests, run } from "@/lib/db";

type Route = { match: RegExp; status?: number; json?: unknown; text?: string; contentType?: string };

/** Replaces global fetch with a router. Unmatched URLs fail loudly so tests never hit the network. */
export function mockFetch(routes: Route[]) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    const r = routes.find((x) => x.match.test(url));
    if (!r) throw new Error(`Unmocked fetch: ${url}`);
    const body = r.json !== undefined ? JSON.stringify(r.json) : (r.text ?? "");
    return new Response(body, {
      status: r.status ?? 200,
      headers: { "content-type": r.contentType ?? (r.json !== undefined ? "application/json" : "text/html") },
    });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

export function freshDb() {
  resetDbForTests();
}

export function makeUser(email = "a@example.com", name = "Asha Rao") {
  return run("INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, 'x', ?)", email, name, nowIso()).lastId;
}

export const ghJob = (over: Record<string, unknown> = {}) => ({
  id: 101,
  internal_job_id: 55,
  title: "Senior Frontend Engineer",
  updated_at: "2026-12-01T10:00:00-05:00",
  first_published: "2026-11-20T10:00:00-05:00",
  requisition_id: "REQ-1",
  location: { name: "Remote - India" },
  absolute_url: "https://job-boards.greenhouse.io/acme/jobs/101",
  language: "en",
  company_name: "Acme",
  metadata: [{ id: 1, name: "Location Type", value: "Remote", value_type: "single_select" }],
  content:
    "&lt;h3&gt;Requirements&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;4+ years of experience building web apps&lt;/li&gt;&lt;li&gt;React and TypeScript&lt;/li&gt;&lt;/ul&gt;&lt;h3&gt;Nice to have&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;GraphQL&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;Questions? Email recruiting@acme.com&lt;/p&gt;",
  departments: [{ id: 1, name: "Engineering" }],
  offices: [{ id: 1, name: "Bengaluru" }],
  ...over,
});
