import Link from "next/link";
import { markSentAction, updateDraftAction } from "@/app/actions";
import { ActionForm, DraftEditor, Submit } from "@/components/client";
import { ago, Badge, btn, Empty, fmtDate, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listDrafts, outreachFacts } from "@/features/outreach/service";

export default async function OutreachPage({ searchParams }: PageProps<"/outreach">) {
  const user = await requireUser();
  const show = (await searchParams).show === "sent" ? "SENT" : "DRAFT";
  const all = listDrafts(user.id);
  const drafts = all.filter((d) => d.status === show);

  return (
    <>
      <PageHeader
        title="Outreach"
        sub="Drafts you can edit, copy or open in your own mail app. JobReach never sends messages. A message is recorded as sent only when you confirm it."
      />
      <div className="mb-4 flex gap-2 text-sm">
        <Link href="/outreach" className={show === "DRAFT" ? "font-semibold underline underline-offset-4" : "text-muted"}>
          Drafts ({all.filter((d) => d.status === "DRAFT").length})
        </Link>
        <Link href="/outreach?show=sent" className={show === "SENT" ? "font-semibold underline underline-offset-4" : "text-muted"}>
          Sent ({all.filter((d) => d.status === "SENT").length})
        </Link>
      </div>
      {drafts.length === 0 ? (
        <Empty title={show === "DRAFT" ? "No drafts" : "Nothing sent yet"}>Open a tracked job and use “Draft email” in its Follow up section.</Empty>
      ) : (
        <div className="space-y-4">
          {drafts.map((d) => (
            <article key={d.id} className="rounded-lg border border-line bg-card p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Link href={`/jobs/${d.job_id}#follow-up`} className="font-medium hover:underline">
                    {d.title}
                  </Link>
                  <span className="text-sm text-muted"> · {d.company_name}</span>
                  <div className="text-xs text-muted">
                    {d.channel === "EMAIL" ? "Email" : "LinkedIn note"} to {d.contact_name ?? d.contact_email ?? "no specific person"} · {d.generated_by === "AI" ? "AI-polished" : "template"} · created {ago(d.created_at)}
                  </div>
                </div>
                <Badge tone={d.status === "SENT" ? "good" : "neutral"}>{d.status === "SENT" ? `Sent ${fmtDate(d.sent_at)}` : "Not sent"}</Badge>
              </div>
              <DraftEditor draft={d} facts={outreachFacts(user.id, d.application_id, d.contact_id)} to={d.contact_email} saveAction={updateDraftAction} editable={d.status === "DRAFT"} />
              {d.channel === "LINKEDIN" && d.contact_profile && (
                <a href={d.contact_profile} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm text-accent hover:underline">
                  Open their profile to send it yourself ↗
                </a>
              )}
              {d.status === "DRAFT" && (
                <ActionForm action={markSentAction} className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                  <input type="hidden" name="draftId" value={d.id} />
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" name="confirm" value="yes" required /> I sent this myself
                  </label>
                  <Submit className={btn}>Record as sent</Submit>
                </ActionForm>
              )}
            </article>
          ))}
        </div>
      )}
    </>
  );
}
