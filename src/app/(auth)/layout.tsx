import { Wordmark } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-16 max-w-5xl items-center px-5">
        <Wordmark href="/login" />
      </header>
      <main className="mx-auto grid max-w-5xl items-center gap-12 px-5 py-10 md:grid-cols-[1.2fr_1fr]">
        <div>
          <h1 className="text-5xl leading-[1.05] md:text-6xl">
            Jobs that <em>write back.</em>
          </h1>
          <p className="mt-5 max-w-md text-lg text-muted">
            JobReach finds active roles where the person hiring shared their email, and drafts your first note from your resume. You read it. You send it.
          </p>
          <ul className="mt-8 space-y-3 text-[15px]">
            <li><b className="font-serif text-lg font-normal italic">Finds.</b> <span className="text-muted">Live roles, with a real email in the post.</span></li>
            <li><b className="font-serif text-lg font-normal italic">Explains.</b> <span className="text-muted">Why this role. Why you. What to check first.</span></li>
            <li><b className="font-serif text-lg font-normal italic">Drafts.</b> <span className="text-muted">Your experience, in your words. Every line shown.</span></li>
            <li><b className="font-serif text-lg font-normal italic">Never guesses.</b> <span className="text-muted">No invented emails. Nothing sent without you.</span></li>
          </ul>
        </div>
        <div className="rounded-2xl bg-card p-6 shadow-card">{children}</div>
      </main>
      <footer className="mx-auto max-w-5xl px-5 pb-8 text-xs text-faint">JobReach · independent prototype · runs locally.</footer>
    </div>
  );
}
