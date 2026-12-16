import Link from "next/link";

export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5" aria-label="JobReach, home">
      <span className="grid size-7 place-items-center rounded-[9px] bg-amber font-serif text-lg leading-none text-ink">J</span>
      <span className="font-serif text-[26px] leading-none tracking-tight">JobReach</span>
    </Link>
  );
}
