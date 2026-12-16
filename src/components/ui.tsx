import Link from "next/link";
import type { ReactNode } from "react";

// Presentational building blocks shared by server pages. No state, no effects.

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export const btn =
  "inline-flex items-center justify-center gap-1.5 rounded-xl border border-line bg-card px-3.5 py-2 text-sm font-medium text-ink hover:bg-panel disabled:opacity-50 disabled:cursor-not-allowed";
export const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-medium text-paper hover:bg-black disabled:opacity-50 disabled:cursor-not-allowed";
export const btnAccent =
  "inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-50";
export const btnLink = "text-sm font-medium text-accent hover:text-accent-strong underline-offset-2 hover:underline";
export const input =
  "w-full rounded-xl border border-line bg-card px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none";
export const label = "block text-xs font-medium uppercase tracking-wide text-muted mb-1";

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-serif text-3xl leading-tight">{title}</h1>
        {sub && <p className="mt-1 max-w-2xl text-sm text-muted">{sub}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Card({ children, className, title, aside }: { children: ReactNode; className?: string; title?: ReactNode; aside?: ReactNode }) {
  return (
    <section className={cx("rounded-2xl bg-card p-5 shadow-card", className)}>
      {(title || aside) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="text-lg">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";
const TONE: Record<Tone, string> = {
  neutral: "bg-paper text-muted border-line",
  good: "bg-good-soft text-good border-transparent",
  warn: "bg-warn-soft text-warn border-transparent",
  bad: "bg-bad-soft text-bad border-transparent",
  info: "bg-info-soft text-info border-transparent",
  accent: "bg-accent-soft text-accent-strong border-transparent",
};

export function Badge({ children, tone = "neutral", title }: { children: ReactNode; tone?: Tone; title?: string }) {
  return (
    <span title={title} className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", TONE[tone])}>
      {children}
    </span>
  );
}

export function FitBadge({ label, score }: { label: string; score: number }) {
  const tone: Tone = label === "Strong fit" ? "accent" : label === "Fit" ? "good" : "neutral";
  return (
    <Badge tone={tone} title={`Deterministic score ${score}/100`}>
      {label}
    </Badge>
  );
}

const JOB_STATUS: Record<string, { tone: Tone; text: string; help: string }> = {
  OPEN: { tone: "good", text: "Open", help: "Listed by the source when last checked." },
  UNVERIFIED: { tone: "neutral", text: "Availability unverified", help: "This source can't confirm whether the job is still open." },
  STALE: { tone: "warn", text: "Not recently verified", help: "Not re-confirmed with the source recently." },
  CLOSED: { tone: "bad", text: "Closed", help: "The source no longer lists this job." },
};

export function JobStatusBadge({ status, reason }: { status: string; reason?: string | null }) {
  const s = JOB_STATUS[status] ?? JOB_STATUS.UNVERIFIED;
  return (
    <Badge tone={s.tone} title={reason ?? s.help}>
      {s.text}
    </Badge>
  );
}

const CONTACT_TONE: Record<string, Tone> = {
  VERIFIED_PUBLIC_SOURCE: "good",
  DOMAIN_CHECKED: "info",
  UNVERIFIED: "neutral",
  STALE: "warn",
  UNAVAILABLE: "bad",
};
export const contactTone = (s: string): Tone => CONTACT_TONE[s] ?? "neutral";

const APP_TONE: Record<string, Tone> = {
  SAVED: "neutral",
  READY_TO_APPLY: "info",
  APPLIED: "accent",
  FOLLOW_UP_DUE: "warn",
  RESPONSE_RECEIVED: "good",
  INTERVIEW: "good",
  OFFER: "good",
  REJECTED: "bad",
  CLOSED: "neutral",
};
export const appTone = (s: string): Tone => APP_TONE[s] ?? "neutral";

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line bg-card/60 px-6 py-10 text-center">
      <p className="font-serif text-lg">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Notice({ tone = "warn", children }: { tone?: Tone; children: ReactNode }) {
  return <div className={cx("rounded-md border px-3 py-2 text-sm", TONE[tone])}>{children}</div>;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "unknown";
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms)) return "unknown";
  const d = Math.floor(ms / 86_400_000);
  if (ms < 0) return `in ${Math.ceil(-ms / 86_400_000)} days`;
  if (d === 0) {
    const h = Math.floor(ms / 3_600_000);
    return h <= 0 ? "just now" : `${h}h ago`;
  }
  if (d < 30) return `${d}d ago`;
  if (d < 365) return `${Math.floor(d / 30)}mo ago`;
  return `${Math.floor(d / 365)}y ago`;
}

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";

export function Stat({ label: l, value, href, hint }: { label: string; value: number; href?: string; hint?: string }) {
  const inner = (
    <div className="rounded-lg border border-line bg-card px-4 py-3 hover:border-faint">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{l}</div>
      <div className="mt-1 font-serif text-3xl">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-faint">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}

export function Field({ name, title, children, hint }: { name?: string; title: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block" htmlFor={name}>
      <span className={label}>{title}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  );
}
