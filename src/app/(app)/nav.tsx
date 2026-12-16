"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Today" },
  { href: "/applications", label: "My applications" },
  { href: "/profile", label: "Profile" },
  { href: "/radar", label: "Radar" },
  { href: "/pipeline", label: "Pipeline" },
];

export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="flex gap-1">
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link key={l.href} href={l.href} className={`rounded-full px-3 py-1.5 text-sm ${active ? "bg-card font-medium text-ink shadow-card" : "text-muted hover:text-ink"}`}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
