import type { Card } from "@/features/shortlists/service";

/** What a company sees about a candidate before both sides opt in. */
export function ProfileCard({ card }: { card: Card }) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-sans text-[17px] font-medium tracking-normal">{card.label}</h2>
          <p className="text-sm text-muted">
            {[card.headline, card.years != null && card.years > 0 ? `${card.years} year${card.years === 1 ? "" : "s"}` : null, card.places.length ? `prefers ${card.places.join(" / ")}` : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span className="whitespace-nowrap rounded-full bg-accent-soft px-2.5 py-0.5 text-[13px] text-accent-strong" title={`Score ${card.score}/100`}>{card.fit}</span>
      </div>
      {card.shown.length > 0 && (
        <div className="mt-3">
          <p className="text-[13px] text-muted">Your posting asks for, and their resume shows:</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {card.shown.map((s) => <span key={s} className="rounded-full border border-line bg-paper px-2.5 py-0.5 text-[13px]">{s}</span>)}
          </div>
        </div>
      )}
      {card.evidence.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {card.evidence.map((e) => (
            <li key={e.skill} className="font-serif text-[16px] italic leading-snug">&ldquo;{e.line}&rdquo;</li>
          ))}
        </ul>
      )}
      {card.notShown.length > 0 && <p className="mt-2 text-sm text-muted">Not shown in their resume: {card.notShown.join(", ")}.</p>}
    </>
  );
}
