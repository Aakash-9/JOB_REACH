import Link from "next/link";
import { deleteSavedSearchAction, importJobAction, saveJobAction, saveSearchAction } from "@/app/actions";
import { ActionForm, Submit } from "@/components/client";
import { Badge, btn, btnLink, btnPrimary, Card, cx, Empty, Field, FitBadge, input, JobStatusBadge, Notice, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { truncate } from "@/lib/text";
import { all } from "@/lib/db";
import { arrangementLabel, employmentLabel } from "@/features/matching/match";
import { getProfile } from "@/features/profile/repo";
import { LEVELS, listSavedSearches, searchJobs, SearchParamsSchema, SOURCE_LABEL, type JobCard } from "@/features/jobs/search";
import { EMPLOYMENT_TYPES, WORK_ARRANGEMENTS } from "@/features/jobs/types";
import { FreshnessLine, SalaryLine } from "./shared";

const LEVEL_LABEL: Record<string, string> = { INTERN: "Intern", ENTRY: "Entry level", MID: "Mid level", SENIOR: "Senior", LEAD: "Lead / staff" };

export default async function JobsPage({ searchParams }: PageProps<"/jobs">) {
  const user = await requireUser();
  const raw = await searchParams;
  const profile = getProfile(user.id);
  const hasParams = Object.keys(raw).length > 0;
  // First visit: start from the profile's preferences so nothing has to be typed every time.
  const input0 = hasParams ? raw : { arrangement: profile.workArrangements.join(","), type: profile.employmentTypes.join(",") };
  const params = SearchParamsSchema.parse(input0);
  const { cards, considered, notices } = await searchJobs(user.id, params);
  const tracked = new Map(all<{ job_id: number; status: string }>("SELECT job_id, status FROM applications WHERE user_id = ?", user.id).map((r) => [r.job_id, r.status]));
  const saved = listSavedSearches(user.id);
  const currentQs = new URLSearchParams(
    Object.entries({ ...params, arrangement: params.arrangement.join(","), type: params.type.join(","), verifiedOnly: params.verifiedOnly ? "1" : "" })
      .filter(([, v]) => v !== undefined && v !== "" && v !== null)
      .map(([k, v]) => [k, String(v)]),
  ).toString();

  return (
    <>
      <PageHeader
        title="Find jobs"
        sub="Ranked by how well each role fits your profile. Every score comes with its reasons, and with what's still unknown."
      />
      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <div className="space-y-4">
          <form method="get" className="space-y-3 rounded-lg border border-line bg-card p-4">
            <Field title="Role or keywords">
              <input name="q" defaultValue={params.q} placeholder="e.g. frontend engineer" className={input} />
            </Field>
            <Field title="Must mention skills" hint="Comma separated. Leave empty to rank by your profile skills.">
              <input name="skills" defaultValue={params.skills} placeholder="React, SQL" className={input} />
            </Field>
            <Field title="Location">
              <input name="location" defaultValue={params.location} placeholder="Bengaluru, London…" className={input} />
            </Field>
            <fieldset>
              <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Work arrangement</legend>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {WORK_ARRANGEMENTS.filter((a) => a !== "UNKNOWN").map((a) => (
                  <label key={a} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" name="arrangement" value={a} defaultChecked={params.arrangement.includes(a)} /> {arrangementLabel(a)}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Employment type</legend>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {EMPLOYMENT_TYPES.filter((t) => t !== "UNKNOWN").map((t) => (
                  <label key={t} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" name="type" value={t} defaultChecked={params.type.includes(t)} /> {employmentLabel(t)}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-2 gap-2">
              <Field title="Level">
                <select name="level" defaultValue={params.level ?? ""} className={input}>
                  <option value="">Any</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {LEVEL_LABEL[l]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field title="Posted within">
                <select name="days" defaultValue={params.days ?? ""} className={input}>
                  <option value="">Any time</option>
                  <option value="3">3 days</option>
                  <option value="7">7 days</option>
                  <option value="30">30 days</option>
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field title="Min salary">
                <input name="minSalary" type="number" min={0} defaultValue={params.minSalary ?? ""} className={input} />
              </Field>
              <Field title="Company">
                <input name="company" defaultValue={params.company} className={input} />
              </Field>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="verifiedOnly" value="1" defaultChecked={params.verifiedOnly} className="mt-1" />
              <span>Only jobs confirmed open by their source</span>
            </label>
            <p className="text-xs text-faint">Filters are dealbreakers. Jobs that don&apos;t state a value aren&apos;t hidden; their card says what&apos;s unknown.</p>
            <div className="flex gap-2">
              <button className={btnPrimary}>Search</button>
              <Link href="/jobs?q=" className={btn}>
                Reset
              </Link>
            </div>
          </form>

          <Card title="Saved searches">
            {saved.length === 0 ? (
              <p className="text-xs text-muted">Save this search to rerun it in one click.</p>
            ) : (
              <ul className="mb-3 space-y-1">
                {saved.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
                    <Link href={`/jobs?${new URLSearchParams(JSON.parse(s.params) as Record<string, string>)}`} className="truncate hover:underline">
                      {s.name}
                    </Link>
                    <form action={deleteSavedSearchAction}>
                      <input type="hidden" name="id" value={s.id} />
                      <button className="text-xs text-faint hover:text-bad" aria-label={`Delete ${s.name}`}>
                        Remove
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <ActionForm action={saveSearchAction} className="flex gap-2">
              <input type="hidden" name="params" value={currentQs} />
              <input name="name" placeholder="Name this search" required maxLength={60} className={input} />
              <Submit className={btn}>Save</Submit>
            </ActionForm>
          </Card>

          <Card title="Found a job elsewhere?">
            <p className="mb-2 text-xs text-muted">
              Paste its URL. Greenhouse, Lever and Ashby links are read through their official APIs. LinkedIn pages are never read: add the title and company and we keep the link for you to apply there.
            </p>
            <ActionForm action={importJobAction} className="space-y-2">
              <input name="url" type="url" required placeholder="https://…" className={input} />
              <input name="title" placeholder="Job title (if asked)" className={input} />
              <input name="company" placeholder="Company (if asked)" className={input} />
              <Submit className={btn} pendingText="Reading…">
                Add job
              </Submit>
            </ActionForm>
          </Card>
        </div>

        <div className="min-w-0 space-y-3">
          {notices.map((n) => (
            <Notice key={n}>{n}</Notice>
          ))}
          <p className="text-sm text-muted">
            {cards.length ? `Showing ${cards.length} of ${considered} matching jobs` : null}
            {!hasParams && (profile.workArrangements.length || profile.employmentTypes.length) ? " · filters pre-filled from your profile" : ""}
          </p>
          {cards.length === 0 ? (
            <Empty title="No jobs match yet">
              {considered === 0 && !params.q ? (
                <>
                  Add employer job boards on the{" "}
                  <Link href="/sources" className={btnLink}>
                    Job sources
                  </Link>{" "}
                  page, or search a role to query the configured job search providers.
                </>
              ) : (
                "Try fewer filters or a broader role. Jobs are never invented to fill this list."
              )}
            </Empty>
          ) : (
            cards.map((c) => <JobCardView key={c.job.id} card={c} tracked={tracked.get(c.job.id)} />)
          )}
        </div>
      </div>
    </>
  );
}

function JobCardView({ card, tracked }: { card: JobCard; tracked?: string }) {
  const { job, match } = card;
  const notShown = match.requirements.filter((r) => !r.evidence && r.importance === "required").map((r) => r.skill);
  const isLinkedIn = /linkedin\.com/i.test(job.apply_url);
  return (
    <article className="rounded-lg border border-line bg-card p-4 hover:border-faint">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/jobs/${job.id}`} className="text-base font-semibold hover:underline">
            {job.title}
          </Link>
          <div className="mt-0.5 text-sm text-muted">
            {job.company_name}
            {job.location ? ` · ${truncate(job.location, 90)}` : ""}
            {job.work_arrangement !== "UNKNOWN" ? ` · ${arrangementLabel(job.work_arrangement)}` : ""}
            {job.employment_type !== "UNKNOWN" ? ` · ${employmentLabel(job.employment_type)}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <FitBadge label={match.label} score={match.score} />
          <JobStatusBadge status={job.status} reason={job.status_reason} />
        </div>
      </div>

      {match.why.length > 0 && <p className="mt-2 text-sm">{match.why.slice(0, 2).join(" ")}</p>}
      {(notShown.length > 0 || match.conflicts.length > 0 || match.notMet.length > 0) && (
        <div className="mt-1.5 space-y-0.5 text-sm">
          {match.conflicts.concat(match.notMet).slice(0, 2).map((c) => (
            <p key={c} className="text-bad">
              {c}
            </p>
          ))}
          {notShown.length > 0 && (
            <p className="text-warn">
              Not shown in your profile: {notShown.slice(0, 4).join(", ")}
              {notShown.length > 4 ? ` +${notShown.length - 4}` : ""}. You may still have them.
            </p>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-faint">
        <SalaryLine job={job} />
        <FreshnessLine job={job} />
        <span>
          Source:{" "}
          {job.source === "himalayas" ? (
            <a href="https://himalayas.app" target="_blank" rel="noopener noreferrer" className="underline">
              via Himalayas
            </a>
          ) : (
            SOURCE_LABEL[job.source]
          )}
          {card.alsoListedOn.length > 0 && ` (also on ${[...new Set(card.alsoListedOn.map((a) => a.source))].join(", ")})`}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link href={`/jobs/${job.id}`} className={btn}>
          Details &amp; contacts
        </Link>
        <a href={job.apply_url} target="_blank" rel="noopener noreferrer" className={cx(btn, job.status === "CLOSED" && "pointer-events-none opacity-50")}>
          {isLinkedIn ? "Apply on LinkedIn ↗" : "Apply on original site ↗"}
        </a>
        {tracked ? (
          <Badge tone="accent">Tracked</Badge>
        ) : (
          <ActionForm action={saveJobAction}>
            <input type="hidden" name="jobId" value={job.id} />
            <Submit className={btn} pendingText="Saving…">
              Save
            </Submit>
          </ActionForm>
        )}
      </div>
    </article>
  );
}
