import Link from "next/link";
import { deleteAccountAction, deleteAllApplicationsAction, deleteResumeAction, saveProfileAction, uploadResumeAction } from "@/app/actions";
import { ActionForm, Submit } from "@/components/client";
import { ago, Badge, btn, btnPrimary, Card, Field, input, Notice, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { arrangementLabel, employmentLabel } from "@/features/matching/match";
import { findSkills } from "@/features/matching/skills";
import { activeResume, getProfile, listResumes } from "@/features/profile/repo";
import { EMPLOYMENT_TYPES, WORK_ARRANGEMENTS } from "@/features/jobs/types";

export default async function ProfilePage({ searchParams }: PageProps<"/profile">) {
  const user = await requireUser();
  const welcome = (await searchParams).welcome === "1";
  const p = getProfile(user.id);
  const resumes = listResumes(user.id);
  const active = activeResume(user.id);
  const resumeSkills = active?.extracted_text ? findSkills(active.extracted_text) : [];
  const notInProfile = resumeSkills.filter((s) => !p.skills.some((x) => x.toLowerCase() === s.toLowerCase()));

  return (
    <>
      <PageHeader title="Profile & settings" sub="What you tell JobReach is all it uses: for matching, for drafts, and nothing else." />
      {welcome && (
        <div className="mb-4">
          <Notice tone="info">Welcome! Start with your skills and the roles you want. Matching and drafts only use what you add here.</Notice>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card title="About you">
          <ActionForm action={saveProfileAction} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field title="Name">
                <input name="name" defaultValue={p.name} required className={input} />
              </Field>
              <Field title="Email" hint="Used as the sign-off in your drafts.">
                <input value={p.email} disabled className={input} />
              </Field>
            </div>
            <Field title="Headline" hint="One line, in your words. Drafts quote it as written.">
              <input name="headline" defaultValue={p.headline ?? ""} maxLength={200} placeholder="Frontend engineer who builds design systems" className={input} />
            </Field>
            <Field title="Skills" hint="Comma separated. Only skills listed here (or found in your resume, if you allow it) count as evidence.">
              <textarea name="skills" rows={2} defaultValue={p.skills.join(", ")} className={input} placeholder="React, TypeScript, Figma, SQL" />
            </Field>
            {notInProfile.length > 0 && (
              <p className="text-xs text-muted">
                In your resume but not listed here: <span className="text-ink">{notInProfile.join(", ")}</span>
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field title="Years of experience">
                <input name="yearsExperience" type="number" min={0} max={60} step={0.5} defaultValue={p.yearsExperience ?? ""} className={input} />
              </Field>
              <Field title="Experience level">
                <select name="experienceLevel" defaultValue={p.experienceLevel ?? ""} className={input}>
                  <option value="">Not set</option>
                  <option value="INTERN">Intern / student</option>
                  <option value="ENTRY">Entry level</option>
                  <option value="MID">Mid level</option>
                  <option value="SENIOR">Senior</option>
                  <option value="LEAD">Lead / staff</option>
                </select>
              </Field>
            </div>
            <Field title="Roles you want" hint="Comma separated, e.g. Frontend Engineer, Product Engineer">
              <input name="preferredRoles" defaultValue={p.preferredRoles.join(", ")} className={input} />
            </Field>
            <Field title="Preferred locations" hint="Cities or countries, comma separated.">
              <input name="preferredLocations" defaultValue={p.preferredLocations.join(", ")} className={input} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <fieldset>
                <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Work arrangement</legend>
                {WORK_ARRANGEMENTS.filter((a) => a !== "UNKNOWN").map((a) => (
                  <label key={a} className="mr-3 inline-flex items-center gap-1.5 text-sm">
                    <input type="checkbox" name="workArrangements" value={a} defaultChecked={p.workArrangements.includes(a)} /> {arrangementLabel(a)}
                  </label>
                ))}
              </fieldset>
              <fieldset>
                <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Employment type</legend>
                {EMPLOYMENT_TYPES.filter((t) => t !== "UNKNOWN").map((t) => (
                  <label key={t} className="mr-3 inline-flex items-center gap-1.5 text-sm">
                    <input type="checkbox" name="employmentTypes" value={t} defaultChecked={p.employmentTypes.includes(t)} /> {employmentLabel(t)}
                  </label>
                ))}
              </fieldset>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field title="Minimum salary">
                <input name="minSalary" type="number" min={0} defaultValue={p.minSalary ?? ""} className={input} />
              </Field>
              <Field title="Currency">
                <input name="salaryCurrency" maxLength={3} defaultValue={p.salaryCurrency ?? ""} placeholder="USD" className={input} />
              </Field>
              <Field title="LinkedIn URL">
                <input name="linkedinUrl" type="url" defaultValue={p.linkedinUrl ?? ""} className={input} />
              </Field>
            </div>
            <fieldset className="rounded-md border border-line p-3">
              <legend className="px-1 text-xs font-medium uppercase tracking-wide text-muted">Privacy</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="useResumeForMatching" defaultChecked={p.useResumeForMatching} className="mt-1" />
                <span>Use my resume as evidence when matching jobs</span>
              </label>
              <label className="mt-1 flex items-start gap-2 text-sm">
                <input type="checkbox" name="useResumeForOutreach" defaultChecked={p.useResumeForOutreach} className="mt-1" />
                <span>Use skills from my resume in outreach drafts</span>
              </label>
              <label className="mt-1 flex items-start gap-2 text-sm">
                <input type="checkbox" name="openToShortlists" defaultChecked={p.openToShortlists} className="mt-1" />
                <span>Put an anonymised version of my profile on shortlists for companies hiring now. No name, email or employer is shown; you are named only if a company asks for you and you accept.</span>
              </label>
              <p className="mt-1 text-xs text-faint">Resume text never leaves this app unless you turn on AI polish, which sends only your name, headline, years and matched skills.</p>
            </fieldset>
            <Submit className={btnPrimary}>Save profile</Submit>
          </ActionForm>
        </Card>

        <div className="space-y-4">
          <Card title="Resume">
            <ActionForm action={uploadResumeAction} className="space-y-2">
              <input name="resume" type="file" accept=".pdf,.txt,.md,application/pdf,text/plain" required className="block w-full text-sm" />
              <p className="text-xs text-faint">PDF or plain text, up to 5 MB. Stored privately in the app&apos;s data folder.</p>
              <Submit className={btn} pendingText="Uploading…">
                Upload
              </Submit>
            </ActionForm>
            {resumes.length > 0 && (
              <ul className="mt-3 space-y-2 border-t border-line pt-3">
                {resumes.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <div className="truncate">{r.filename}</div>
                      <div className="text-xs text-faint">
                        {Math.round(r.size_bytes / 1024)} KB · {ago(r.created_at)} {r.is_active ? <Badge tone="good">In use</Badge> : null}
                      </div>
                    </div>
                    <ActionForm action={deleteResumeAction}>
                      <input type="hidden" name="resumeId" value={r.id} />
                      <Submit className="text-xs text-faint hover:text-bad">Delete</Submit>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
            {active && <p className="mt-2 text-xs text-muted">{resumeSkills.length} recognised skills in the active resume.</p>}
          </Card>

          <Card title="Advanced">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Link href="/jobs" className="text-accent hover:underline">Browse all jobs</Link>
              <Link href="/sources" className="text-accent hover:underline">Job sources</Link>
              <Link href="/contacts" className="text-accent hover:underline">Hiring contacts</Link>
              <Link href="/outreach" className="text-accent hover:underline">Outreach history</Link>
            </div>
          </Card>

          <Card title="Your data">
            <ActionForm action={deleteAllApplicationsAction} className="space-y-2">
              <p className="text-sm">Delete all tracked applications, drafts and history.</p>
              <input name="confirm" placeholder="Type DELETE" className={input} />
              <Submit className={btn}>Delete applications</Submit>
            </ActionForm>
            <ActionForm action={deleteAccountAction} className="mt-4 space-y-2 border-t border-line pt-4">
              <p className="text-sm">Delete your account, profile, resumes and everything you added.</p>
              <input name="confirm" placeholder="Type DELETE" className={input} />
              <Submit className="rounded-md bg-bad px-3 py-1.5 text-sm font-medium text-white">Delete account</Submit>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
