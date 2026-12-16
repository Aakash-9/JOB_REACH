import { logoutAction } from "@/app/actions";
import { Wordmark } from "@/components/brand";
import { requireUser } from "@/lib/auth";
import { NavLinks } from "./nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 bg-[#f4f0e6e6] backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-6 px-5">
          <Wordmark />
          <div className="ml-auto flex items-center gap-2">
            <NavLinks />
            <form action={logoutAction}>
              <button className="rounded-full px-3 py-1.5 text-sm text-muted hover:text-ink">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-5 py-6">{children}</main>
      <footer className="mx-auto max-w-5xl px-5 pb-8 text-xs text-faint">JobReach · independent prototype · runs locally.</footer>
    </div>
  );
}
