import { z } from "zod";
import { fetchJson, ProviderError } from "@/lib/http";

export interface WebResult {
  title: string;
  url: string;
  description: string;
}

/** A web search API used to find public recruiter profiles. Add another vendor by implementing this. */
export interface ContactSearchProvider {
  name: string;
  label: string;
  search(query: string): Promise<WebResult[]>;
}

// Brave Search API: GET https://api.search.brave.com/res/v1/web/search, header X-Subscription-Token.
// Brave's FAQ says storing results needs a plan with storage rights, so JobReach never stores raw results:
// candidates are shown live and only saved if the user chooses to save one (as their own note, with its source URL).
const BraveResponse = z.object({
  web: z
    .object({ results: z.array(z.object({ title: z.string(), url: z.string(), description: z.string().nullish() })) })
    .nullish(),
});

export const brave: ContactSearchProvider = {
  name: "brave",
  label: "Brave Search",
  async search(query) {
    const key = process.env.BRAVE_SEARCH_API_KEY;
    if (!key) throw new ProviderError("Brave Search is not configured", "AUTH");
    const qs = new URLSearchParams({ q: query, count: "10", text_decorations: "false", safesearch: "moderate" });
    const data = await fetchJson(`https://api.search.brave.com/res/v1/web/search?${qs}`, {
      provider: "Brave Search",
      headers: { "X-Subscription-Token": key },
      retries: 1,
    });
    const parsed = BraveResponse.safeParse(data);
    if (!parsed.success) throw new ProviderError("Brave Search returned an unexpected response", "INVALID_RESPONSE");
    return (parsed.data.web?.results ?? []).map((r) => ({ title: r.title, url: r.url, description: r.description ?? "" }));
  },
};

const PROVIDERS: Record<string, ContactSearchProvider> = { brave };

/**
 * The configured provider, or why there isn't one.
 * CONTACT_SEARCH_PROVIDER picks a vendor explicitly; otherwise Brave is used when its key is present.
 */
export function getContactSearchProvider(env: Record<string, string | undefined> = process.env): { provider: ContactSearchProvider | null; reason: string | null } {
  const name = (env.CONTACT_SEARCH_PROVIDER ?? (env.BRAVE_SEARCH_API_KEY ? "brave" : "")).trim().toLowerCase();
  if (!name || name === "none") return { provider: null, reason: "No web search provider is configured, so public profiles weren't searched." };
  const provider = PROVIDERS[name];
  if (!provider) return { provider: null, reason: `Unsupported contact search provider "${name}". Supported: ${Object.keys(PROVIDERS).join(", ")}.` };
  if (name === "brave" && !env.BRAVE_SEARCH_API_KEY) return { provider: null, reason: "CONTACT_SEARCH_PROVIDER is brave but BRAVE_SEARCH_API_KEY is missing." };
  return { provider, reason: null };
}
