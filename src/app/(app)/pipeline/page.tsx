import { headers } from "next/headers";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { CopyButton } from "@/components/client";
import { ago, cx, fmtDate } from "@/components/ui";
import { mailtoHref } from "@/features/outreach/draft";
import { money } from "@/features/shortlists/anon";
import { countSamples } from "@/features/shortlists/samples";
import { pipeline, type Stage } from "@/features/shortlists/service";
import { advanceAction, markSentAction, samplesAction } from "@/app/shortlist-actions";

const STAGE: Record<Stage, { label: string; style: string }> = {
  SHORTLISTED: { label: "Waiting for the company", style: "border border-line text-muted" },
  INTRO_REQUESTED: { label: "Company asked · waiting for candidate", style: "bg-amber/25 text-ink" },
  ACCEPTED: { label: "Both said yes · introduce them", style: "bg-accent-soft text-accent-strong" },
  DECLINED: { label: "Candidate passed", style: "border border-line text-faint" },
  INTERVIEWING: { label: "Interviewing", style: "bg-accent-soft text-accent-strong" },
  HIRED: { label: "Hired", style: "bg-good-soft text-good" },
  CLOSED: { label: "Closed", style: "border border-line text-faint" },
};

const small = "rounded-lg border border-line bg-card px-2.5 py-1 text-[13px] hover:bg-panel";

export default async function PipelinePage({ searchParams }: PageProps<"/pipeline">) {
  await requireUser();
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3001"}`;
  const error = (await searchParams).error;
  const lists = pipeline(origin);
  const entries = lists.flatMap((l) => l.entries);
  const samples = countSamples();
  const count = (...s: Stage[]) => entries.filter((e) => s.includes(e.stage)).length;

  const sum = (pick: (e: (typeof entries)[number]) => number | null) => {
    const by = new Map<string, number>();
    for (const e of entries) {
      const v = pick(e);
      if (v) by.set(e.currency ?? "USD", (by.get(e.currency ?? "USD") ?? 0) + v);
    }
    return by.size ? [...by].map(([c, v]) => money(v, c)).join(" + ") : "—";
  };
  const earned = sum((e) => (e.stage === "HIRED" ? (e.fee?.amount ?? null) : null));
  const refundable = sum((e) => (e.stage === "HIRED" && e.fee?.inRefundWindow ? e.fee.amount : null));
  const forecast = sum((e) => (e.stage === "INTERVIEWING" ? (e.fee?.amount ?? null) : null));

  const steps: [string, string, number | null][] = [
    ["Radar spots a company hiring", "New roles on its own board", null],
    ["Shortlist sent", "2–3 anonymised candidates", lists.filter((l) => l.sentAt || l.viewedAt).length],
    ["Company asks for an intro", "One click on the link", count("INTRO_REQUESTED", "ACCEPTED", "DECLINED", "INTERVIEWING", "HIRED")],
    ["Candidate says yes", "Named only now", count("ACCEPTED", "INTERVIEWING", "HIRED")],
    ["Interviewing", "Team tracks it", count("INTERVIEWING", "HIRED")],
    ["Hired → fee", "10% of first-year base", count("HIRED")],
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-3">
        <span className="inline-block rounded-full border border-line bg-card px-3 py-1 text-xs text-muted">JobReach team view</span>
        <h1 className="text-[40px] leading-[1.1]">From hiring signal <em>to fee.</em></h1>
        <p className="max-w-2xl text-[17px] text-muted">
          A company that is hiring right now gets a short, anonymised list of people who fit the role. It asks for an intro, the candidate
          agrees, and JobReach earns only when someone is hired.
        </p>
      </div>

      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {steps.map(([title, sub, n], i) => (
          <li key={title} className="rounded-2xl bg-card p-3.5 shadow-card">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-faint">{i + 1}</span>
              {n != null ? <span className="font-serif text-[26px] leading-none">{n}</span> : <Link href="/radar" className="text-sm underline underline-offset-2">Radar →</Link>}
            </div>
            <div className="mt-1.5 text-[14px] font-medium leading-snug">{title}</div>
            <div className="text-[13px] text-muted">{sub}</div>
          </li>
        ))}
      </ol>

      <div className="grid gap-2 sm:grid-cols-3">
        {[
          [earned, "fees earned"],
          [refundable, "of that, still in the 90-day refund window"],
          [forecast, "forecast from interviews with a salary entered"],
        ].map(([v, l]) => (
          <div key={l} className="rounded-2xl bg-card p-4 shadow-card">
            <div className="font-serif text-[26px] leading-none">{v}</div>
            <div className="mt-1.5 text-[13px] leading-snug text-muted">{l}</div>
          </div>
        ))}
      </div>

      {error && <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">{error}</p>}

      <form action={samplesAction} className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-line px-3 py-2.5 text-sm text-muted">
        {samples ? (
          <>
            <span>{samples} labelled sample candidates are in the pool for this demo.</span>
            <button name="op" value="remove" className={small}>Remove samples</button>
          </>
        ) : (
          <>
            <span>Only candidates who opt in from their profile can be shortlisted. To demo on one laptop:</span>
            <button name="op" value="add" className={small}>Add 6 labelled sample candidates</button>
          </>
        )}
      </form>

      <div className="space-y-4">
        {lists.map((l) => {
          const mailto = mailtoHref(l.contact, l.email.subject, l.email.body);
          return (
            <article key={l.id} id={l.link.split("/s/")[1]} className="scroll-mt-24 rounded-[14px] bg-card p-4 shadow-card sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-sans text-[17px] font-medium tracking-normal">{l.job.company}</h2>
                  <p className="text-sm text-muted">
                    <a href={l.job.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{l.job.title}</a> · built {ago(l.createdAt)}
                    {!l.job.open && " · role no longer on their board"}
                  </p>
                </div>
                <span className={cx("whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px]", l.viewedAt ? "bg-good-soft text-good" : l.sentAt ? "bg-paper text-muted" : "border border-line text-muted")}>
                  {l.viewedAt ? `Opened ${ago(l.viewedAt)}` : l.sentAt ? "Sent · not opened yet" : "Not sent yet"}
                </span>
              </div>

              <div className="mt-3 rounded-xl bg-paper px-3 py-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted">Company link</span>
                  <a href={l.link} target="_blank" rel="noopener noreferrer" className="truncate font-mono text-[12px] underline underline-offset-2">{l.link.replace(/^https?:\/\//, "")}</a>
                  <CopyButton text={l.link} label="Copy" />
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer list-none text-ink underline-offset-2 hover:underline">
                    Email to {l.contact ?? `${l.job.company}'s hiring team`}
                  </summary>
                  <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-line bg-card p-3 font-sans text-sm leading-relaxed">{`Subject: ${l.email.subject}\n\n${l.email.body}`}</pre>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {mailto && <a href={mailto} className="rounded-lg bg-ink px-3 py-1.5 text-[13px] text-paper">Open in mail app</a>}
                    <CopyButton text={`${l.email.subject}\n\n${l.email.body}`} label="Copy email" />
                    {!l.contact && <span className="self-center text-[13px] text-faint">No public hiring email: send it through their board or a warm intro.</span>}
                  </div>
                </details>
                {!l.sentAt && (
                  <form action={markSentAction} className="mt-2">
                    <input type="hidden" name="shortlistId" value={l.id} />
                    <button className={cx(small, "border-good text-good")}>I sent it to the company</button>
                  </form>
                )}
              </div>

              <ul className="mt-3 divide-y divide-line">
                {l.entries.map((e) => (
                  <li key={e.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="w-24 text-sm text-muted">{e.label}</span>
                      <span className="font-medium">{e.name}</span>
                      <span className="text-[13px] text-faint">score {e.score}</span>
                      <span className={cx("ml-auto rounded-full px-2.5 py-0.5 text-[12px]", STAGE[e.stage].style)}>{STAGE[e.stage].label}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 pl-0 text-[13px] sm:pl-[108px]">
                      {(e.stage === "INTRO_REQUESTED" || e.stage === "SHORTLISTED") && (
                        <a href={e.candidateLink} target="_blank" rel="noopener noreferrer" className="text-muted underline underline-offset-2 hover:text-ink">candidate&apos;s link ↗</a>
                      )}
                      {e.intro && e.stage === "ACCEPTED" && (
                        <details className="w-full">
                          <summary className="cursor-pointer list-none underline-offset-2 hover:underline">Intro email for both</summary>
                          <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-line bg-paper p-3 font-sans text-sm leading-relaxed">{`Subject: ${e.intro.subject}\n\n${e.intro.body}`}</pre>
                          <div className="mt-2"><CopyButton text={`${e.intro.subject}\n\n${e.intro.body}`} label="Copy intro" /></div>
                        </details>
                      )}
                      {e.stage === "ACCEPTED" && (
                        <Step entryId={e.id} to="INTERVIEWING" label="Mark interviewing" />
                      )}
                      {e.stage === "INTERVIEWING" && (
                        <form action={advanceAction} className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="entryId" value={e.id} />
                          <input name="salary" inputMode="numeric" placeholder="First-year base" defaultValue={e.salary ?? ""} className="w-36 rounded-lg border border-line bg-card px-2.5 py-1" aria-label="First-year base salary" />
                          <select name="currency" defaultValue={e.currency ?? "INR"} className="rounded-lg border border-line bg-card px-2 py-1" aria-label="Currency">
                            {["INR", "USD", "EUR", "GBP", "CAD", "SGD"].map((c) => <option key={c}>{c}</option>)}
                          </select>
                          <button name="to" value="HIRED" className={cx(small, "border-good text-good")}>Mark hired</button>
                          {e.fee && <span className="text-faint">fee {money(e.fee.amount, e.currency)}</span>}
                        </form>
                      )}
                      {e.stage === "HIRED" && e.fee && (
                        <span className="text-good">
                          Fee {money(e.fee.amount, e.currency)} on {money(e.salary!, e.currency)} ·{" "}
                          {e.fee.inRefundWindow ? `refundable until ${fmtDate(e.fee.refundUntil)}` : "refund window passed"}
                        </span>
                      )}
                      {["SHORTLISTED", "INTRO_REQUESTED", "ACCEPTED", "INTERVIEWING"].includes(e.stage) && (
                        <Step entryId={e.id} to="CLOSED" label="Close" quiet />
                      )}
                      {e.sample && <span className="text-faint">sample</span>}
                    </div>
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
        {!lists.length && (
          <p className="rounded-[14px] bg-card p-5 text-muted shadow-card">
            No shortlists yet. Open the <Link href="/radar" className="text-ink underline underline-offset-2">Radar</Link> and click
            &ldquo;Build shortlist&rdquo; on a role with candidates who fit.
          </p>
        )}
      </div>

      <p className="border-t border-line pt-4 text-xs leading-relaxed text-faint">
        The company&apos;s request and the candidate&apos;s yes happen on their own links; the team can&apos;t click them for them. JobReach never
        sends email from here: the team sends each note from their own mail. Salaries are typed in from the offer, never estimated.
      </p>
    </div>
  );
}

function Step({ entryId, to, label, quiet }: { entryId: number; to: "INTERVIEWING" | "CLOSED"; label: string; quiet?: boolean }) {
  return (
    <form action={advanceAction}>
      <input type="hidden" name="entryId" value={entryId} />
      <button name="to" value={to} className={quiet ? "px-1 text-faint hover:text-ink" : small}>{label}</button>
    </form>
  );
}
