import Link from "next/link";
import { Badge, contactTone, Empty, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { CATEGORY_LABEL, effectiveStatus, STATUS_LABEL } from "@/features/contacts/rank";
import { contactsForUser, evidenceFor } from "@/features/contacts/service";

export default async function ContactsPage() {
  const user = await requireUser();
  const rows = contactsForUser(user.id);
  // one row per contact, listing the tracked jobs at that company
  const byContact = new Map<number, (typeof rows)[number] & { jobs: { id: number; title: string }[] }>();
  for (const r of rows) {
    const c = byContact.get(r.id) ?? { ...r, jobs: [] };
    if (r.job_title && !c.jobs.some((j) => j.id === r.app_job_id)) c.jobs.push({ id: r.app_job_id, title: r.job_title });
    byContact.set(r.id, c);
  }
  const contacts = [...byContact.values()];
  const evidence = evidenceFor(contacts.map((c) => c.id));

  return (
    <>
      <PageHeader
        title="Hiring contacts"
        sub="People and inboxes connected to companies you're tracking. Each one shows where it came from and how sure we are. Contacts are never generated or guessed."
      />
      {contacts.length === 0 ? (
        <Empty title="No contacts yet">Open a job you&apos;ve saved and choose “Find hiring contacts”.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-card">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-line bg-paper text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Contact</th>
                <th className="px-3 py-2 font-medium">Company / jobs</th>
                <th className="px-3 py-2 font-medium">Reach</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {contacts.map((c) => {
                const status = effectiveStatus(c);
                const ev = evidence.filter((e) => e.contact_id === c.id);
                return (
                  <tr key={c.id} className="align-top">
                    <td className="px-3 py-2.5">
                      <div className="font-medium">{c.name ?? c.email}</div>
                      <div className="text-xs text-muted">{[c.title, CATEGORY_LABEL[c.category]].filter(Boolean).join(" · ")}</div>
                      {c.owner_user_id && <div className="text-xs text-faint">Added by you</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <div>{c.company_name}</div>
                      {c.jobs.map((j) => (
                        <Link key={j.id} href={`/jobs/${j.id}`} className="block text-xs text-accent hover:underline">
                          {j.title}
                        </Link>
                      ))}
                    </td>
                    <td className="px-3 py-2.5">
                      {c.email && <div className="font-mono text-[13px]">{c.email}</div>}
                      {c.profile_url && (
                        <a href={c.profile_url} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">
                          Public profile ↗
                        </a>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone={contactTone(status)}>{STATUS_LABEL[status]}</Badge>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted">
                      {ev.slice(0, 2).map((e) => (
                        <div key={e.source_url}>
                          <a href={e.source_url} target="_blank" rel="noopener noreferrer" className="underline">
                            {e.description}
                          </a>
                        </div>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
