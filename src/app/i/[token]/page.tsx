import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Wordmark } from "@/components/brand";
import { ProfileCard } from "@/components/shortlist-card";
import { candidateView } from "@/features/shortlists/service";
import { respondAction } from "@/app/shortlist-actions";

export const metadata: Metadata = { title: "A company wants to meet you · JobReach", robots: { index: false, follow: false } };

export default async function CandidateRequest({ params }: PageProps<"/i/[token]">) {
  const { token } = await params;
  const v = candidateView(token);
  if (!v) notFound();
  const { company, title } = v.job;

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-16 max-w-2xl items-center px-5">
        <Wordmark href={`/i/${token}`} />
      </header>
      <main className="mx-auto max-w-2xl space-y-6 px-5 py-6">
        {v.stage === "INTRO_REQUESTED" ? (
          <>
            <div className="space-y-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1 text-xs text-muted">
                <span className="size-2 rounded-full bg-amber" /> New request
              </span>
              <h1 className="text-[40px] leading-[1.1]">{company} wants to <em>meet you.</em></h1>
              <p className="text-[17px] text-muted">
                They saw your anonymous profile for their <a href={v.job.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{title}</a> role
                {v.job.location ? ` (${v.job.location.length > 60 ? `${v.job.location.slice(0, 59)}…` : v.job.location})` : ""} and asked for an intro.
                Your name and email go to them only if you say yes.
              </p>
            </div>
            <form action={respondAction} className="flex flex-wrap gap-2">
              <input type="hidden" name="token" value={token} />
              <button name="answer" value="yes" className="rounded-xl bg-ink px-5 py-2.5 text-sm text-paper hover:opacity-90">Yes, introduce me →</button>
              <button name="answer" value="no" className="rounded-xl border border-line bg-card px-5 py-2.5 text-sm hover:bg-panel">Not now</button>
            </form>
          </>
        ) : (
          <div className="space-y-3">
            <h1 className="text-[36px] leading-[1.1]">
              {v.stage === "SHORTLISTED" && <>You&apos;re on a shortlist for <em>{title}</em> at {company}.</>}
              {v.stage === "ACCEPTED" && <>Done. We&apos;ll introduce you to <em>{company}</em> by email.</>}
              {v.stage === "DECLINED" && <>No problem. {company} won&apos;t see your name.</>}
              {v.stage === "INTERVIEWING" && <>You&apos;re talking with <em>{company}</em>. Good luck.</>}
              {v.stage === "HIRED" && <>Congratulations on the <em>{title}</em> role.</>}
              {v.stage === "CLOSED" && <>This request is closed.</>}
            </h1>
            {v.stage === "SHORTLISTED" && <p className="text-[17px] text-muted">If {company} asks to meet you, you&apos;ll decide here before they learn who you are.</p>}
          </div>
        )}

        <section className="rounded-[14px] bg-card p-5 shadow-card">
          <p className="mb-3 text-[13px] uppercase tracking-wide text-faint">What {company} saw</p>
          <ProfileCard card={v.card} />
        </section>
        <p className="text-xs text-faint">You can stop appearing on shortlists any time from your profile settings.</p>
      </main>
    </div>
  );
}
