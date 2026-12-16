"use client";

import { useActionState } from "react";
import { discoverContactsAction, saveCandidateAction, type DiscoveryState } from "@/app/actions";
import { ActionForm, Submit } from "./client";
import { Badge, btn, btnPrimary } from "./ui";

const CATEGORY_TEXT: Record<string, string> = { DEPARTMENT_TA: "Recruiter for this area", PUBLIC_PROFILE: "Recruiter at the company" };

/** Runs public-source discovery and shows exactly what was checked. Search results are shown, never auto-saved. */
export function ContactDiscovery({ jobId, hasRun }: { jobId: number; hasRun: boolean }) {
  const [state, action] = useActionState<DiscoveryState, FormData>(discoverContactsAction, null);
  return (
    <div>
      <form action={action}>
        <input type="hidden" name="jobId" value={jobId} />
        <Submit className={hasRun ? btn : btnPrimary} pendingText="Checking public sources…">
          {hasRun ? "Re-check sources" : "Find hiring contacts"}
        </Submit>
      </form>
      {state?.message && <p className="mt-2 text-sm text-bad">{state.message}</p>}
      {state && state.steps.length > 0 && (
        <ol className="mt-3 space-y-1.5 rounded-md bg-paper p-3 text-sm">
          {state.steps.map((s) => (
            <li key={s.label} className="flex gap-2">
              <span className={s.ok ? "text-good" : "text-faint"}>{s.ok ? "●" : "○"}</span>
              <span>
                <span className="font-medium">{s.label}:</span> {s.outcome}
              </span>
            </li>
          ))}
        </ol>
      )}
      {state && state.candidates.length > 0 && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-muted">
            Public search results that name the company and a recruiting title. They are not confirmed by the company. Save only the ones you
            think are right; nothing here is stored unless you save it.
          </p>
          {state.candidates.map((c) => (
            <div key={c.url} className="rounded-md border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium">{c.name}</span> <span className="text-sm text-muted">· {c.title}</span>
                </div>
                <Badge>{CATEGORY_TEXT[c.category] ?? c.category}</Badge>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-muted">{c.snippet}</p>
              <div className="mt-2 flex items-center gap-2">
                <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">
                  Open source ↗
                </a>
                <ActionForm action={saveCandidateAction}>
                  {Object.entries({ jobId: String(jobId), name: c.name, title: c.title, url: c.url, snippet: c.snippet, category: c.category }).map(([k, v]) => (
                    <input key={k} type="hidden" name={k} value={v} />
                  ))}
                  <Submit className={btn} pendingText="Saving…">
                    Save contact
                  </Submit>
                </ActionForm>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
