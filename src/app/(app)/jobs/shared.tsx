import { ago, fmtDate } from "@/components/ui";
import type { JobRow } from "@/features/jobs/types";

export function SalaryLine({ job }: { job: JobRow }) {
  const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
  if (job.salary_min != null || job.salary_max != null) {
    const range = [job.salary_min, job.salary_max].filter((x): x is number => x != null).map(fmt).join("–");
    return (
      <span className="text-ink">
        {job.salary_currency ?? ""} {range}
        {job.salary_period ? ` / ${job.salary_period.replace(/-?salary$/, "")}` : ""}
      </span>
    );
  }
  if (job.salary_text) return <span className="text-ink" title="As published by the source">{job.salary_text}</span>;
  return <span>Salary not published</span>;
}

/** Posting date only when the source gives one; otherwise the source's update time, labelled as such. */
export function FreshnessLine({ job }: { job: JobRow }) {
  const date = job.posted_at
    ? <span title={fmtDate(job.posted_at)}>Posted {ago(job.posted_at)}</span>
    : job.source_updated_at
      ? <span title={fmtDate(job.source_updated_at)}>Updated on source {ago(job.source_updated_at)}</span>
      : <span>Posting date not published</span>;
  return (
    <>
      {date}
      <span title={job.last_verified_at ? fmtDate(job.last_verified_at) : undefined}>
        {job.last_verified_at ? `Checked ${ago(job.last_verified_at)}` : `Retrieved ${ago(job.retrieved_at)}`}
      </span>
    </>
  );
}
