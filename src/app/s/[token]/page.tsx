import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Wordmark } from "@/components/brand";
import { cx } from "@/components/ui";
import { ProfileCard } from "@/components/shortlist-card";
import { companyView, type Stage } from "@/features/shortlists/service";
import { requestIntroAction } from "@/app/shortlist-actions";

export const metadata: Metadata = { title: "Your shortlist · JobReach", robots: { index: false, follow: false } };

const STATUS: Partial<Record<Stage, (l: string) => string>> = {
  INTRO_REQUESTED: (l) => `Intro requested. Waiting for ${l} to confirm.`,
  ACCEPTED: (l) => `${l} said yes. JobReach will introduce you both by email.`,
  DECLINED: (l) => `${l} passed on this one.`,
  INTERVIEWING: (l) => `You're talking with ${l}.`,
  HIRED: (l) => `Hired. Congratulations to you and ${l}.`,
  CLOSED: () => "Closed.",
};

export default async function CompanyShortlist({ params }: PageProps<"/s/[token]">) {
  const { token } = await params;
  const v = companyView(token);
  if (!v) notFound();
  const n = v.candidates.length;

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-16 max-w-3xl items-center px-5">
        <Wordmark href={`/s/${token}`} />
        <span className="ml-auto text-sm text-muted">for {v.job.company}</span>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-5 py-6">
        <div className="space-y-3">
          <span className="inline-block rounded-full border border-line bg-card px-3 py-1 text-xs text-muted">Shortlist · matched to your posting</span>
          <h1 className="text-[40px] leading-[1.1]">
            {n === 1 ? "One person" : `${n} people`} for your <em>{v.job.title}</em> role.
          </h1>
          <p className="max-w-2xl text-[17px] text-muted">
            Matched against the requirements in <a href={v.job.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">your posting</a>.
            Each person agreed to be put forward anonymously. Names are shared only after you ask and they say yes.
          </p>
          {!v.job.open && <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">This role is no longer on your board. If it&apos;s filled, you can ignore this page.</p>}
        </div>

        {v.candidates.map((c) => (
          <article key={c.id} className="rounded-[14px] bg-card p-5 shadow-card">
            <ProfileCard card={c.card} />
            <div className="mt-4 border-t border-line pt-4">
              {c.stage === "SHORTLISTED" ? (
                <form action={requestIntroAction} className="flex flex-wrap items-center gap-3">
                  <input type="hidden" name="token" value={token} />
                  <input type="hidden" name="entryId" value={c.id} />
                  <button className="rounded-xl bg-ink px-4 py-2.5 text-sm text-paper hover:opacity-90">Request intro to {c.card.label} →</button>
                  <span className="text-sm text-muted">They&apos;ll be asked to confirm first.</span>
                </form>
              ) : (
                <p className={cx("rounded-xl px-3 py-2 text-sm", c.stage === "DECLINED" || c.stage === "CLOSED" ? "bg-paper text-muted" : "bg-good-soft text-good")}>
                  {STATUS[c.stage]?.(c.card.label)}
                </p>
              )}
            </div>
          </article>
        ))}
        {!n && <p className="text-muted">The candidates on this shortlist are no longer available.</p>}

        <p className="border-t border-line pt-4 text-sm leading-relaxed text-muted">
          You pay only if you hire: 10% of first-year base salary, refunded in full if they leave within 90 days. Nothing to sign up for.
        </p>
      </main>
    </div>
  );
}
