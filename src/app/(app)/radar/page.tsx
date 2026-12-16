import { requireUser } from "@/lib/auth";
import { cx, fmtDate } from "@/components/ui";
import { mailtoHref } from "@/features/outreach/draft";
import Link from "next/link";
import { buildRadar, type RadarWhere } from "@/features/radar/service";
import { discoverBoardsAction } from "./actions";
import { buildShortlistAction } from "@/app/shortlist-actions";

const WHERE: { key: RadarWhere; label: string }[] = [
  { key: "all", label: "Everywhere" },
  { key: "india", label: "Roles in India" },
  { key: "remote", label: "Remote roles" },
];

export default async function RadarPage({ searchParams }: PageProps<"/radar">) {
  await requireUser();
  const w = (await searchParams).where;
  const where = WHERE.find((x) => x.key === w)?.key ?? "all";
  const r = await buildRadar(where);
  const hot = r.companies.filter((c) => c.momentum.new14 > 0);
  const pct = (n: number) => (r.totals.open ? Math.round((n / r.totals.open) * 100) : 0);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-3">
        <span className="inline-block rounded-full border border-line bg-card px-3 py-1 text-xs text-muted">JobReach team view</span>
        <h1 className="text-[40px] leading-[1.1]">Who&apos;s hiring <em>right now.</em></h1>
        <p className="max-w-2xl text-[17px] text-muted">
          JobReach earns only when a company hires through JobReach. These companies opened roles on their own career boards in the
          last two weeks. Where candidates fit, build a shortlist and send it: that is the step that turns a listing into a fee.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [r.totals.companies, "companies watched"],
          [r.totals.open, "open roles on their boards"],
          [`${pct(r.totals.fresh)}%`, "posted in the last 7 days"],
          [`${pct(r.totals.stale)}%`, "likely stale (open 90+ days or a talent pool)"],
        ].map(([n, label]) => (
          <div key={String(label)} className="rounded-2xl bg-card p-4 shadow-card">
            <div className="font-serif text-[30px] leading-none">{n}</div>
            <div className="mt-1.5 text-[13px] leading-snug text-muted">{label}</div>
          </div>
        ))}
      </div>

      <nav className="flex flex-wrap gap-1.5">
        {WHERE.map((x) => (
          <Link key={x.key} href={x.key === "all" ? "/radar" : `/radar?where=${x.key}`} className={cx("rounded-full border px-3.5 py-1.5 text-sm", x.key === where ? "border-ink bg-ink text-paper" : "border-line bg-card hover:border-ink")}>
            {x.label}
          </Link>
        ))}
      </nav>

      <form action={discoverBoardsAction} className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <button className="rounded-xl border border-line bg-card px-4 py-2 text-ink hover:bg-panel">Find more companies</button>
        Reads the job-board links employers put in their own Hacker News hiring posts. Once a day.
      </form>

      <div className="space-y-3">
        {hot.slice(0, 30).map((c, i) => {
          const mailto = c.contact ? mailtoHref(c.contact.email, c.intro.subject, c.intro.body) : null;
          return (
            <article key={c.companyId} className="rounded-[14px] bg-card p-4 shadow-card sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-sans text-[17px] font-medium tracking-normal">
                    <span className="mr-2 text-faint">{i + 1}</span>{c.name}
                  </h2>
                  <p className="text-sm text-muted">{c.momentum.why}{c.momentum.teams.length ? ` · ${c.momentum.teams.join(", ")}` : ""}</p>
                </div>
                {c.fits.candidates > 0 && (
                  <span className="whitespace-nowrap rounded-full bg-accent-soft px-2.5 py-0.5 text-[13px] text-accent-strong">
                    {c.fits.candidates} candidate{c.fits.candidates === 1 ? "" : "s"} fit
                  </span>
                )}
              </div>

              <ul className="mt-3 space-y-1 text-[15px]">
                {c.newRoles.map((j) => (
                  <li key={j.id} className="flex justify-between gap-3">
                    <a href={j.url} target="_blank" rel="noopener noreferrer" className="truncate hover:underline">{j.title}</a>
                    <span className={cx("whitespace-nowrap text-sm", j.ageDays <= 7 ? "text-accent-strong" : "text-muted")}>{j.ageDays === 0 ? "today" : `${j.ageDays}d`}</span>
                  </li>
                ))}
              </ul>

              {c.shortlistable.length > 0 && (
                <ul className="mt-3 space-y-1.5 rounded-xl border border-line px-3 py-2.5">
                  {c.shortlistable.map((s) => (
                    <li key={s.jobId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate"><span className="font-medium">{s.title}</span> <span className="text-muted">· {s.candidates} {s.best === "Strong fit" ? "strong " : ""}fit{s.candidates === 1 ? "s" : ""}</span></span>
                      {s.shortlistToken ? (
                        <Link href={`/pipeline#${s.shortlistToken}`} className="text-muted underline underline-offset-2 hover:text-ink">Shortlist in pipeline →</Link>
                      ) : (
                        <form action={buildShortlistAction}>
                          <input type="hidden" name="jobId" value={s.jobId} />
                          <button className="rounded-lg bg-ink px-3 py-1.5 text-[13px] text-paper hover:opacity-90">Build shortlist →</button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-paper px-3 py-2 text-sm">
                {c.contact ? (
                  <>
                    <span className="text-muted">Hiring contact</span>
                    <span className="font-mono text-[13px]">{c.contact.email}</span>
                    <span className="text-faint">· {c.contact.verified ? "published by the company" : "found in a public post"}</span>
                  </>
                ) : (
                  <span className="text-muted">No public hiring email found. Reach them through their board or a warm intro.</span>
                )}
                <a href={c.boardUrl} target="_blank" rel="noopener noreferrer" className="text-muted underline underline-offset-2 hover:text-ink">their board ↗</a>
              </div>

              <details className="group mt-3">
                <summary className="cursor-pointer list-none text-sm text-ink underline-offset-2 hover:underline">Draft a first note to the company</summary>
                <div className="mt-2 space-y-2">
                  <pre className="whitespace-pre-wrap rounded-xl border border-line bg-paper p-3 font-sans text-sm leading-relaxed">{`Subject: ${c.intro.subject}\n\n${c.intro.body}`}</pre>
                  {mailto && <a href={mailto} className="inline-flex rounded-xl bg-ink px-4 py-2 text-sm text-paper">Open in mail app</a>}
                </div>
              </details>
            </article>
          );
        })}
        {!hot.length && <p className="text-muted">No company opened new roles in the last two weeks on the boards JobReach watches. Find more companies above.</p>}
      </div>

      <p className="border-t border-line pt-4 text-xs leading-relaxed text-faint">
        How this works: dates come from each company&apos;s own board (Greenhouse first published, Lever created). Ashby doesn&apos;t publish
        the original date, so an Ashby role is dated only when it appears after JobReach started watching. &ldquo;Taken down&rdquo; counts start{" "}
        {r.watchingSince ? `on ${fmtDate(r.watchingSince)}` : "when JobReach starts watching"}; they grow as JobReach keeps watching. {r.totals.undated} live
        roles have no published date. &ldquo;Candidates fit&rdquo; counts the {r.candidates} candidate{r.candidates === 1 ? "" : "s"} who opted in to
        shortlists and whose target role or skills match. Nothing here is sent anywhere.
      </p>
    </div>
  );
}
