import Link from "next/link";
import { deleteApplicationAction, updateStatusAction } from "@/app/actions";
import { AutoSubmitSelect } from "@/components/client";
import { ago, appTone, Badge, btnPrimary, Empty, fmtDate, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { APPLICATION_STATUSES, listApplications, STATUS_LABEL, type ApplicationStatus } from "@/features/applications/service";

const COLUMNS: { title: string; statuses: ApplicationStatus[]; hint: string }[] = [
  { title: "Saved", statuses: ["SAVED", "READY_TO_APPLY"], hint: "Not applied yet" },
  { title: "Applied", statuses: ["APPLIED"], hint: "Waiting to hear back" },
  { title: "Follow-up due", statuses: ["FOLLOW_UP_DUE"], hint: "A week without a reply" },
  { title: "In conversation", statuses: ["RESPONSE_RECEIVED", "INTERVIEW", "OFFER"], hint: "Replies, interviews, offers" },
  { title: "Closed", statuses: ["REJECTED", "CLOSED"], hint: "Finished" },
];

export default async function ApplicationsPage() {
  const user = await requireUser();
  const apps = listApplications(user.id);

  return (
    <>
      <PageHeader
        title="My applications"
        sub="Change a status right here. Follow-ups become due 7 days after you apply or last reach out; change the date on the job page."
        actions={
          <Link href="/jobs" className={btnPrimary}>
            Find jobs
          </Link>
        }
      />
      {apps.length === 0 ? (
        <Empty title="Nothing tracked yet">Save a job from the search page, or mark one as applied, and it shows up here.</Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {COLUMNS.map((col) => {
            const items = apps.filter((a) => col.statuses.includes(a.status));
            return (
              <section key={col.title} className="rounded-lg bg-paper/60">
                <div className="mb-2 flex items-baseline justify-between px-1">
                  <h2 className="text-sm font-semibold">{col.title}</h2>
                  <span className="text-xs text-faint">{items.length}</span>
                </div>
                <p className="mb-2 px-1 text-xs text-faint">{col.hint}</p>
                <div className="space-y-2">
                  {items.map((a) => (
                    <article key={a.id} className="rounded-lg border border-line bg-card p-3">
                      <Link href={`/jobs/${a.job_id}`} className="block text-sm font-medium leading-snug hover:underline">
                        {a.title}
                      </Link>
                      <div className="text-xs text-muted">{a.company_name}</div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <Badge tone={appTone(a.status)}>{STATUS_LABEL[a.status]}</Badge>
                        {a.job_status === "CLOSED" && <Badge tone="bad">Listing closed</Badge>}
                      </div>
                      <dl className="mt-2 space-y-0.5 text-xs text-muted">
                        {a.applied_at && <div>Applied {fmtDate(a.applied_at)}</div>}
                        {a.last_contact_at && <div>Last contact {ago(a.last_contact_at)}</div>}
                        {a.next_follow_up_at && !["REJECTED", "CLOSED", "OFFER"].includes(a.status) && <div>Follow up {fmtDate(a.next_follow_up_at)}</div>}
                      </dl>
                      <form action={updateStatusAction} className="mt-2">
                        <input type="hidden" name="appId" value={a.id} />
                        <AutoSubmitSelect
                          name="status"
                          defaultValue={a.status}
                          className="w-full rounded border border-line bg-card px-1.5 py-1 text-xs"
                          options={APPLICATION_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
                        />
                        <noscript>
                          <button className="mt-1 text-xs">Update</button>
                        </noscript>
                      </form>
                      <div className="mt-2 flex items-center justify-between">
                        <Link href={`/jobs/${a.job_id}#follow-up`} className="text-xs text-accent hover:underline">
                          {a.status === "FOLLOW_UP_DUE" ? "Draft follow-up" : "Open"}
                        </Link>
                        <form action={deleteApplicationAction}>
                          <input type="hidden" name="appId" value={a.id} />
                          <button className="text-xs text-faint hover:text-bad">Remove</button>
                        </form>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
