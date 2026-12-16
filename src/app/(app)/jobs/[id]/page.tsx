import Link from "next/link";
import { notFound } from "next/navigation";
import {
  addContactAction,
  deleteContactAction,
  deleteDraftAction,
  generateDraftsAction,
  markAppliedAction,
  markSentAction,
  recordResponseAction,
  saveJobAction,
  setCompanyDomainAction,
  updateApplicationAction,
  updateDraftAction,
  updateStatusAction,
  verifyJobAction,
} from "@/app/actions";
import { ContactDiscovery } from "@/components/contact-discovery";
import { ActionForm, AutoSubmitSelect, DraftEditor, Submit } from "@/components/client";
import { ago, appTone, Badge, btn, btnAccent, btnPrimary, Card, contactTone, cx, Empty, Field, fmtDate, FitBadge, input, JobStatusBadge, Notice } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { truncate } from "@/lib/text";
import { APPLICATION_STATUSES, applicationEvents, getApplicationForJob, refreshFollowUps, STATUS_LABEL } from "@/features/applications/service";
import { CATEGORY_LABEL, CONTACT_CATEGORIES, STATUS_LABEL as CONTACT_STATUS } from "@/features/contacts/rank";
import { contactsForJob } from "@/features/contacts/service";
import { getContactSearchProvider } from "@/features/contacts/search-providers";
import { getCompany, getJobForUser, jobExtra } from "@/features/jobs/repo";
import { SOURCE_LABEL } from "@/features/jobs/search";
import { analyzeDescription, arrangementLabel, employmentLabel, matchJob } from "@/features/matching/match";
import { aiConfigured } from "@/features/outreach/ai";
import { draftsForApplication, outreachFacts, outreachHistory } from "@/features/outreach/service";
import { candidateFacts, listResumes } from "@/features/profile/repo";
import { FreshnessLine, SalaryLine } from "../shared";

export default async function JobPage({ params }: PageProps<"/jobs/[id]">) {
  const user = await requireUser();
  const jobId = Number((await params).id);
  const job = Number.isInteger(jobId) ? getJobForUser(jobId, user.id) : undefined;
  if (!job) notFound();

  refreshFollowUps(user.id);
  const { facts, profile } = candidateFacts(user.id);
  const match = matchJob(
    {
      title: job.title, descriptionText: job.description_text, descriptionIsSnippet: !!job.description_is_snippet, location: job.location,
      workArrangement: job.work_arrangement, employmentType: job.employment_type, salaryMin: job.salary_min, salaryMax: job.salary_max,
      salaryCurrency: job.salary_currency, salaryText: job.salary_text, sourceLabel: SOURCE_LABEL[job.source],
    },
    facts,
  );
  const desc = analyzeDescription(job.description_text);
  const extra = jobExtra(job);
  const questions = Array.isArray(extra.applicationQuestions) ? (extra.applicationQuestions as string[]) : [];
  const company = getCompany(job.company_id);
  const app = getApplicationForJob(user.id, job.id);
  const contacts = contactsForJob(user.id, job);
  const resumes = listResumes(user.id);
  const drafts = app ? draftsForApplication(user.id, app.id) : [];
  const history = app ? outreachHistory(user.id, app.id) : [];
  const events = app ? applicationEvents(user.id, app.id) : [];
  const isLinkedIn = /linkedin\.com/i.test(job.apply_url);
  const applied = app && !["SAVED", "READY_TO_APPLY"].includes(app.status);
  const searchProvider = getContactSearchProvider();
  const demonstrated = match.requirements.filter((r) => r.evidence);
  const notEvidenced = match.requirements.filter((r) => !r.evidence);

  return (
    <>
      <Link href="/jobs" className="text-sm text-muted hover:underline">
        ← Back to jobs
      </Link>
      <header className="mt-2 mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-serif text-3xl leading-tight">{job.title}</h1>
            <p className="mt-1 text-muted">
              {job.company_name}
              {company?.domain ? ` · ${company.domain}` : ""}
              {job.location ? ` · ${truncate(job.location, 200)}` : ""}
              {job.work_arrangement !== "UNKNOWN" ? ` · ${arrangementLabel(job.work_arrangement)}` : ""}
              {job.employment_type !== "UNKNOWN" ? ` · ${employmentLabel(job.employment_type)}` : ""}
              {job.department ? ` · ${job.department}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <FitBadge label={match.label} score={match.score} />
            <JobStatusBadge status={job.status} reason={job.status_reason} />
            {app && <Badge tone={appTone(app.status)}>{STATUS_LABEL[app.status]}</Badge>}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-faint">
          <SalaryLine job={job} />
          <FreshnessLine job={job} />
          <span>
            Source:{" "}
            {job.source === "himalayas" ? (
              <a href="https://himalayas.app" target="_blank" rel="noopener noreferrer" className="underline">
                data from Himalayas
              </a>
            ) : (
              SOURCE_LABEL[job.source]
            )}
          </span>
          {job.status_reason && <span>{job.status_reason}</span>}
        </div>
      </header>

      {job.status === "CLOSED" && <Notice tone="bad">The source no longer lists this job. You can still track it and follow up on an application you already made.</Notice>}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_360px]">
        {/* ---------- why it fits ---------- */}
        <Card title="Why this role, why you" aside={<span className="text-xs text-faint">Score {match.score}/100 · deterministic</span>}>
          {match.why.length > 0 ? (
            <ul className="space-y-1 text-sm">
              {match.why.map((w) => (
                <li key={w} className="flex gap-2">
                  <span className="text-good">✓</span>
                  {w}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nothing in your profile clearly matches yet. Add skills and preferred roles on your profile.</p>
          )}

          {match.requirements.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Skills the posting mentions</h3>
              <div className="flex flex-wrap gap-1.5">
                {demonstrated.map((r) => (
                  <Badge key={r.skill} tone="good" title={`${r.importance} · shown in your ${r.evidence}`}>
                    {r.skill} · in your {r.evidence}
                  </Badge>
                ))}
                {notEvidenced.map((r) => (
                  <Badge key={r.skill} tone={r.importance === "required" ? "warn" : "neutral"} title={`${r.importance} · not mentioned in your profile or resume`}>
                    {r.skill} · {r.importance === "required" ? "required, not shown" : r.importance === "preferred" ? "nice to have" : "mentioned"}
                  </Badge>
                ))}
              </div>
              {notEvidenced.some((r) => r.importance === "required") && (
                <p className="mt-2 text-xs text-muted">
                  &quot;Not shown&quot; means your profile and resume don&apos;t mention it, not that you lack it. If you have it,{" "}
                  <Link href="/profile" className="text-accent hover:underline">
                    add it to your profile
                  </Link>
                  .
                </p>
              )}
            </div>
          )}

          {(match.notMet.length > 0 || match.conflicts.length > 0) && (
            <div className="mt-4">
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">What needs checking</h3>
              <ul className="space-y-1 text-sm text-bad">
                {[...match.notMet, ...match.conflicts].map((c) => (
                  <li key={c}>• {c}</li>
                ))}
              </ul>
            </div>
          )}
          {match.unknowns.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Not known from the listing</h3>
              <ul className="space-y-0.5 text-sm text-muted">
                {match.unknowns.map((u) => (
                  <li key={u}>• {u}</li>
                ))}
              </ul>
            </div>
          )}
          <details className="mt-4 text-xs text-muted">
            <summary className="cursor-pointer">How the score is calculated</summary>
            <ul className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-5">
              {match.breakdown.map((b) => (
                <li key={b.label} className="rounded bg-paper px-2 py-1">
                  {b.label}: <span className="font-medium text-ink">{b.points}</span>/{b.max}
                </li>
              ))}
            </ul>
            <p className="mt-2">Required skills count double. Unknown values get partial credit instead of a guess. No AI is used for scoring.</p>
          </details>
        </Card>

        {/* ---------- apply & track ---------- */}
        <Card title="Apply" className="h-fit">
          <p className="text-sm text-muted">
            {isLinkedIn ? "This job is on LinkedIn. Apply there yourself; JobReach never automates LinkedIn." : `Apply on the employer's own application page (${SOURCE_LABEL[job.source]}).`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href={job.apply_url} target="_blank" rel="noopener noreferrer" className={btnAccent}>
              {isLinkedIn ? "Apply on LinkedIn ↗" : "Open application page ↗"}
            </a>
            {job.listing_url !== job.apply_url && (
              <a href={job.listing_url} target="_blank" rel="noopener noreferrer" className={btn}>
                View original listing ↗
              </a>
            )}
          </div>
          <ActionForm action={verifyJobAction} className="mt-2">
            <input type="hidden" name="jobId" value={job.id} />
            <Submit className="text-xs text-accent hover:underline" pendingText="Checking with source…">
              Check if it&apos;s still open
            </Submit>
          </ActionForm>
          {questions.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted">The application form asks {questions.length} questions</summary>
              <ul className="mt-1 list-disc pl-5 text-xs text-muted">
                {questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </details>
          )}

          <div className="mt-4 border-t border-line pt-4">
            {!applied ? (
              <>
                <p className="mb-2 text-sm">
                  <span className="font-medium">Applied already?</span> <span className="text-muted">Opening the page above doesn&apos;t count. Tell us when you&apos;ve submitted.</span>
                </p>
                <ActionForm action={markAppliedAction} className="space-y-2">
                  <input type="hidden" name="jobId" value={job.id} />
                  <div className="grid grid-cols-2 gap-2">
                    <Field title="Date">
                      <input type="date" name="appliedOn" defaultValue={new Date().toISOString().slice(0, 10)} max={new Date().toISOString().slice(0, 10)} className={input} />
                    </Field>
                    <Field title="Resume used">
                      <select name="resumeId" className={input} defaultValue={resumes.find((r) => r.is_active)?.id ?? ""}>
                        <option value="">Not recorded</option>
                        {resumes.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.filename}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <Field title="Where">
                    <input name="source" defaultValue={isLinkedIn ? "LinkedIn" : "Company application page"} className={input} />
                  </Field>
                  <Submit className={btnPrimary}>I&apos;ve applied</Submit>
                </ActionForm>
                {!app && (
                  <ActionForm action={saveJobAction} className="mt-2">
                    <input type="hidden" name="jobId" value={job.id} />
                    <Submit className="text-xs text-accent hover:underline">Not yet. Save it for later</Submit>
                  </ActionForm>
                )}
              </>
            ) : (
              <div className="space-y-3">
                <div className="text-sm">
                  Applied <span className="font-medium">{fmtDate(app.applied_at)}</span>
                  {app.application_source ? ` via ${app.application_source}` : ""}
                </div>
                <form action={updateStatusAction} className="flex items-center gap-2">
                  <input type="hidden" name="appId" value={app.id} />
                  <AutoSubmitSelect name="status" defaultValue={app.status} options={APPLICATION_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
                  <noscript>
                    <button className={btn}>Update</button>
                  </noscript>
                </form>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* ---------- hiring contacts ---------- */}
      <Card
        className="mt-4"
        title="Who hires for this role"
        aside={<span className="text-xs text-faint">Public sources only · {searchProvider.provider ? `profile search via ${searchProvider.provider.label}` : "profile search not configured"}</span>}
      >
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <div className="space-y-2">
            {contacts.length === 0 ? (
              <Empty title="No contacts found yet">
                JobReach checks this posting, the company&apos;s own careers and contact pages{searchProvider.provider ? ", and public recruiter profiles" : ""}. If nothing is published, it says so instead of guessing an address.
              </Empty>
            ) : (
              contacts.map(({ contact: c, status, evidence, reasons, evidence_rows }) => (
                <div key={c.id} className="rounded-md border border-line p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-medium">{c.name ?? c.email ?? "Contact"}</div>
                      <div className="text-sm text-muted">{[c.title, CATEGORY_LABEL[c.category]].filter(Boolean).join(" · ")}</div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone={contactTone(status)}>{CONTACT_STATUS[status]}</Badge>
                      <Badge title="Strength of public evidence (not a probability)">{evidence} evidence</Badge>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3 text-sm">
                    {c.email && <span className="font-mono text-[13px]">{c.email}</span>}
                    {c.profile_url && (
                      <a href={c.profile_url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                        Public profile ↗
                      </a>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-muted">Why: {reasons.join(" ")}</p>
                  <details className="mt-1 text-xs text-muted">
                    <summary className="cursor-pointer">Evidence ({evidence_rows.length})</summary>
                    <ul className="mt-1 space-y-1">
                      {evidence_rows.map((e) => (
                        <li key={e.source_url}>
                          {e.description} ·{" "}
                          <a href={e.source_url} target="_blank" rel="noopener noreferrer" className="underline">
                            source
                          </a>{" "}
                          · seen {ago(e.observed_at)}
                          {e.excerpt && <div className="mt-0.5 italic text-faint">“{e.excerpt}”</div>}
                        </li>
                      ))}
                    </ul>
                  </details>
                  {c.owner_user_id === user.id && (
                    <form action={deleteContactAction} className="mt-1">
                      <input type="hidden" name="contactId" value={c.id} />
                      <button className="text-xs text-faint hover:text-bad">Remove</button>
                    </form>
                  )}
                </div>
              ))
            )}
          </div>
          <div className="space-y-4">
            <ContactDiscovery jobId={job.id} hasRun={contacts.length > 0} />
            {company && !company.domain && (
              <ActionForm action={setCompanyDomainAction} className="space-y-2">
                <input type="hidden" name="jobId" value={job.id} />
                <Field title="Company website" hint="Needed to check the company's own careers pages.">
                  <input name="website" placeholder="company.com" className={input} required />
                </Field>
                <Submit className={btn}>Set website</Submit>
              </ActionForm>
            )}
            <details className="rounded-md border border-line p-3 text-sm">
              <summary className="cursor-pointer font-medium">Add a contact you found</summary>
              <ActionForm action={addContactAction} className="mt-2 space-y-2">
                <input type="hidden" name="jobId" value={job.id} />
                <input name="name" placeholder="Name" className={input} />
                <input name="title" placeholder="Their job title" className={input} />
                <input name="email" type="email" placeholder="Business email (if published)" className={input} />
                <input name="profileUrl" type="url" placeholder="Public profile URL" className={input} />
                <input name="sourceUrl" type="url" required placeholder="Where you found them (URL)" className={input} />
                <select name="category" className={input} defaultValue="DEPARTMENT_TA">
                  {CONTACT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-faint">Emails get a domain check only. That doesn&apos;t prove the mailbox exists, and the contact stays marked as such.</p>
                <Submit className={btn}>Save contact</Submit>
              </ActionForm>
            </details>
          </div>
        </div>
      </Card>

      {/* ---------- follow-up ---------- */}
      <Card className="mt-4" title={<span id="follow-up">Follow up</span>}>
        {!app ? (
          <p className="text-sm text-muted">Save or mark this job as applied to draft a follow-up.</p>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
            <div className="space-y-4">
              <ActionForm action={generateDraftsAction} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="appId" value={app.id} />
                <Field title="Write to">
                  <select name="contactId" className={cx(input, "min-w-56")} defaultValue={app.contact_id ?? contacts.find((c) => c.status !== "UNAVAILABLE")?.contact.id ?? ""}>
                    <option value="">No specific person</option>
                    {contacts
                      .filter((c) => c.status !== "UNAVAILABLE")
                      .map(({ contact: c }) => (
                        <option key={c.id} value={c.id}>
                          {c.name ?? c.email} {c.title ? `(${c.title})` : ""}
                        </option>
                      ))}
                  </select>
                </Field>
                {aiConfigured() && (
                  <label className="flex items-center gap-1.5 pb-2 text-sm">
                    <input type="checkbox" name="useAi" /> Polish with AI (fact-checked)
                  </label>
                )}
                <Submit className={btnPrimary} pendingText="Drafting…">
                  Draft email{drafts.length ? " again" : ""}
                </Submit>
              </ActionForm>
              {!applied && <p className="text-xs text-warn">You haven&apos;t marked this job as applied, so the draft won&apos;t mention an application.</p>}
              {!profile.useResumeForOutreach && <p className="text-xs text-faint">Drafts use your profile only. Allow resume use for outreach in Profile settings to include resume skills.</p>}

              {drafts.length === 0 ? (
                <p className="text-sm text-muted">No drafts yet.</p>
              ) : (
                drafts.map((d) => (
                  <div key={d.id} className="rounded-md border border-line p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium uppercase tracking-wide text-muted">
                        {d.channel === "EMAIL" ? "Email" : "LinkedIn note"} · {d.contact_name ?? d.contact_email ?? "no specific person"} · {d.generated_by === "AI" ? "AI-polished" : "template"} · {ago(d.created_at)}
                      </span>
                      <Badge tone={d.status === "SENT" ? "good" : "neutral"}>{d.status === "SENT" ? `Sent ${fmtDate(d.sent_at)}` : "Draft, not sent"}</Badge>
                    </div>
                    <DraftEditor
                      draft={d}
                      facts={outreachFacts(user.id, app.id, d.contact_id)}
                      to={d.contact_email}
                      saveAction={updateDraftAction}
                      editable={d.status === "DRAFT"}
                    />
                    {d.status === "DRAFT" && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                        <ActionForm action={markSentAction} className="flex flex-wrap items-center gap-2 text-sm">
                          <input type="hidden" name="draftId" value={d.id} />
                          <label className="flex items-center gap-1.5">
                            <input type="checkbox" name="confirm" value="yes" required /> I sent this myself
                          </label>
                          <Submit className={btn}>Record as sent</Submit>
                        </ActionForm>
                        <form action={deleteDraftAction}>
                          <input type="hidden" name="draftId" value={d.id} />
                          <button className="text-xs text-faint hover:text-bad">Delete draft</button>
                        </form>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="space-y-4">
              <ActionForm action={updateApplicationAction} className="space-y-2">
                <input type="hidden" name="appId" value={app.id} />
                <input type="hidden" name="contactId" value={app.contact_id ?? ""} />
                <Field title="Next follow-up" hint={app.last_contact_at ? `Last contact ${fmtDate(app.last_contact_at)}` : "No contact recorded yet"}>
                  <input type="date" name="nextFollowUp" defaultValue={app.next_follow_up_at?.slice(0, 10) ?? ""} className={input} />
                </Field>
                <Field title="Notes">
                  <textarea name="notes" rows={3} defaultValue={app.notes ?? ""} className={input} />
                </Field>
                <Submit className={btn}>Save</Submit>
              </ActionForm>

              <ActionForm action={recordResponseAction} className="space-y-2">
                <input type="hidden" name="appId" value={app.id} />
                <Field title="Got a reply?">
                  <textarea name="note" rows={2} placeholder="What did they say?" className={input} />
                </Field>
                <Submit className={btn}>Record response</Submit>
              </ActionForm>

              <div>
                <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">History</h3>
                <ul className="space-y-1 text-xs text-muted">
                  {[
                    ...history.map((h) => ({ at: h.occurred_at, text: h.event === "SENT" ? `Sent ${h.channel === "EMAIL" ? "email" : "LinkedIn note"}${h.contact_name ? ` to ${h.contact_name}` : ""}` : `Reply: ${h.note ?? ""}` })),
                    ...events.map((e) => ({ at: e.created_at, text: e.type === "CREATED" ? `Tracking started (${STATUS_LABEL[e.to_status as keyof typeof STATUS_LABEL]})` : e.type === "NOTE" ? `Note: ${e.note}` : `${STATUS_LABEL[e.from_status as keyof typeof STATUS_LABEL] ?? e.from_status} → ${STATUS_LABEL[e.to_status as keyof typeof STATUS_LABEL] ?? e.to_status}${e.note ? `: ${e.note}` : ""}` })),
                  ]
                    .sort((a, b) => b.at.localeCompare(a.at))
                    .map((h, i) => (
                      <li key={i}>
                        <span className="text-faint">{fmtDate(h.at)}</span> · {h.text}
                      </li>
                    ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* ---------- description ---------- */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {desc.requirementLines.length > 0 && (
          <Card title="Requirements (as written)">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {desc.requirementLines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          </Card>
        )}
        {desc.responsibilities.length > 0 && (
          <Card title="Responsibilities">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {desc.responsibilities.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <Card className="mt-4" title="Full description">
        {job.description_text ? (
          <>
            {!!job.description_is_snippet && <Notice tone="info">Only an excerpt is available from {SOURCE_LABEL[job.source]}. Read the full listing on the original site.</Notice>}
            <div className="prose-plain mt-2 text-sm">{job.description_text}</div>
          </>
        ) : (
          <p className="text-sm text-muted">The source didn&apos;t provide a description. Open the original listing to read it.</p>
        )}
      </Card>
    </>
  );
}
