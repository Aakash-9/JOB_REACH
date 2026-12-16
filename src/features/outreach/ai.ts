import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { log } from "@/lib/log";
import { checkDraftClaims, relevantSkills, type OutreachFacts } from "./draft";

/** Rewrites text with an LLM. Optional: JobReach works fully without one. */
export interface AIProvider {
  name: string;
  polishEmail(facts: OutreachFacts, draft: { subject: string; body: string }): Promise<{ subject: string; body: string }>;
}

export const aiConfigured = () => !!process.env.ANTHROPIC_API_KEY;

const SYSTEM = `You polish short professional follow-up emails from job candidates to recruiters.
Rules you must follow:
- Use ONLY the facts provided. Never add skills, tools, projects, employers, numbers, achievements or dates that are not in the facts.
- Never imply a previous conversation or relationship with the recipient.
- No urgency, no flattery, no desperation. Polite, specific, under 170 words.
- Keep the job title, company name, the role link line and the sign-off details exactly as given.
Reply in exactly this format:
Subject: <subject line>
---
<email body>`;

export const anthropicProvider: AIProvider = {
  name: "anthropic",
  async polishEmail(facts, draft) {
    const client = new Anthropic(); // reads ANTHROPIC_API_KEY on the server; never sent to the browser
    const factsForModel = {
      candidate: { name: facts.candidate.name, headline: facts.candidate.headline, yearsExperience: facts.candidate.yearsExperience, relevantSkills: relevantSkills(facts) },
      job: { title: facts.job.title, company: facts.job.company },
      appliedOn: facts.application?.appliedAt?.slice(0, 10) ?? null,
      recipient: facts.contact ? { name: facts.contact.name, title: facts.contact.title } : null,
      isFollowUp: facts.isFollowUp,
    };
    const res = await client.beta.messages.create(
      {
        model: "claude-opus-5-5",
        max_tokens: 2000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system: SYSTEM,
        messages: [
          {
            role: "user",
            content: `Facts (the only facts you may use):\n${JSON.stringify(factsForModel, null, 2)}\n\nDraft to polish:\nSubject: ${draft.subject}\n---\n${draft.body}`,
          },
        ],
      },
      { timeout: 60_000 },
    );
    if (res.stop_reason === "refusal") throw new Error("The model declined this request");
    const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    const m = text.match(/^Subject:\s*(.+)\n-{3,}\n([\s\S]+)$/);
    if (!m) throw new Error("The model's reply wasn't in the expected format");
    return { subject: m[1].trim(), body: m[2].trim() };
  },
};

/**
 * Tries the AI polish and accepts it only if it passes the same fact check as any draft.
 * On any problem the deterministic template is kept and the reason is returned.
 */
export async function maybePolish(facts: OutreachFacts, draft: { subject: string; body: string }) {
  if (!aiConfigured()) return { draft, by: "TEMPLATE" as const, note: null };
  try {
    const polished = await anthropicProvider.polishEmail(facts, draft);
    const issues = checkDraftClaims(`${polished.subject}\n${polished.body}`, facts);
    if (issues.length) return { draft, by: "TEMPLATE" as const, note: `AI version rejected by the fact check (${issues[0]}); using the template.` };
    return { draft: polished, by: "AI" as const, note: null };
  } catch (e) {
    const msg = e instanceof Anthropic.APIError ? `API error ${e.status}` : (e as Error).message;
    log.warn("ai_polish_failed", { reason: msg });
    return { draft, by: "TEMPLATE" as const, note: `AI polish unavailable (${msg}); using the template.` };
  }
}
