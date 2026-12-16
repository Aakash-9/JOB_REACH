import { addBoardAction, addSuggestedBoardsAction, syncBoardAction } from "@/app/actions";
import { ActionForm, Submit } from "@/components/client";
import { ago, Badge, btn, btnPrimary, Card, Empty, Field, input, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getContactSearchProvider } from "@/features/contacts/search-providers";
import { aiConfigured } from "@/features/outreach/ai";
import { searchProviders } from "@/features/jobs/sources/aggregators";
import { boardProviders } from "@/features/jobs/sources";
import { SUGGESTED_BOARDS } from "@/features/jobs/suggested-boards";
import { listBoards } from "@/features/jobs/sync";

export default async function SourcesPage() {
  await requireUser();
  const boards = listBoards();
  const contactSearch = getContactSearchProvider();
  const integrations = [
    { name: "Greenhouse job boards", state: "Working", note: "Official public Job Board API. No key needed. Per-company boards." },
    { name: "Lever postings", state: "Working", note: "Official public Postings API (global and EU). No key needed. Per-company sites." },
    { name: "Ashby job boards", state: "Working", note: "Official public Job Postings API. No key needed. Per-company boards." },
    ...searchProviders.map((p) => ({
      name: `${p.label} search`,
      state: p.isConfigured() ? "Working" : "Not configured",
      note:
        p.name === "himalayas"
          ? `Remote jobs. ${process.env.HIMALAYAS_API_KEY ? "Using your API key." : "Public allowance (set HIMALAYAS_API_KEY for higher limits)."} Results cached 1h.`
          : `Aggregator; snippets only, availability unverified. ${p.isConfigured() ? "100 requests/day default quota; results cached 12h." : "Set JOOBLE_API_KEY."}`,
    })),
    { name: "Public contact search", state: contactSearch.provider ? "Working" : "Not configured", note: contactSearch.provider ? `${contactSearch.provider.label}. Results are shown, not stored.` : contactSearch.reason ?? "" },
    { name: "AI draft polish", state: aiConfigured() ? "Working" : "Not configured", note: aiConfigured() ? "Claude, fact-checked against your profile before it's used." : "Optional. Set ANTHROPIC_API_KEY. Templates work without it." },
  ];

  return (
    <>
      <PageHeader
        title="Job sources"
        sub="Employer job boards are read through their official public APIs. Greenhouse, Lever and Ashby have no global search, so you choose which companies' boards to follow."
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <Card title="Add a company">
            <ActionForm action={addBoardAction} className="space-y-2">
              <Field title="Careers page or job board URL" hint="e.g. https://jobs.lever.co/company, https://job-boards.greenhouse.io/company, https://jobs.ashbyhq.com/company or a company's /careers page.">
                <input name="url" type="url" required className={input} placeholder="https://…" />
              </Field>
              <Field title="Company name (optional)">
                <input name="company" className={input} />
              </Field>
              <Submit className={btnPrimary} pendingText="Verifying with the board's API…">
                Verify and add
              </Submit>
            </ActionForm>
          </Card>

          <Card title={`Followed boards (${boards.length})`}>
            {boards.length === 0 ? (
              <Empty title="No boards yet">
                Add a company above, or start with the suggested boards. Each is checked live; nothing is added without a real board behind it.
              </Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-muted">
                    <tr>
                      <th className="py-1.5 font-medium">Company</th>
                      <th className="py-1.5 font-medium">Board</th>
                      <th className="py-1.5 font-medium">Open jobs</th>
                      <th className="py-1.5 font-medium">Last sync</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {boards.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2">{b.company_name ?? b.token}</td>
                        <td className="py-2">
                          <a href={b.careers_url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                            {boardProviders[b.provider].label} · {b.token}
                          </a>
                          {!b.active && <Badge tone="bad">Inactive</Badge>}
                          {b.last_error && <div className="text-xs text-bad">{b.last_error}</div>}
                        </td>
                        <td className="py-2">{b.job_count}</td>
                        <td className="py-2 text-xs text-muted">{b.last_success_at ? ago(b.last_success_at) : "never"}</td>
                        <td className="py-2 text-right">
                          <ActionForm action={syncBoardAction}>
                            <input type="hidden" name="sourceId" value={b.id} />
                            <Submit className="text-xs text-accent hover:underline" pendingText="Syncing…">
                              Sync now
                            </Submit>
                          </ActionForm>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-faint">Boards re-sync automatically when you search, at most every 6 hours. A failed sync never closes jobs.</p>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Suggested boards">
            <p className="mb-2 text-xs text-muted">{SUGGESTED_BOARDS.length} public boards (Greenhouse, Lever, Ashby) to start with. Each is verified live when added.</p>
            <ul className="mb-3 space-y-0.5 text-xs text-muted">
              {SUGGESTED_BOARDS.map((u) => (
                <li key={u} className="truncate">
                  {u.replace("https://", "")}
                </li>
              ))}
            </ul>
            <ActionForm action={addSuggestedBoardsAction}>
              <Submit className={btn} pendingText="Verifying boards…">
                Add suggested boards
              </Submit>
            </ActionForm>
          </Card>
          <Card title="Integrations">
            <ul className="space-y-2.5">
              {integrations.map((i) => (
                <li key={i.name} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{i.name}</span>
                    <Badge tone={i.state === "Working" ? "good" : "neutral"}>{i.state}</Badge>
                  </div>
                  <p className="text-xs text-muted">{i.note}</p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
