import "server-only";
import { all, get, nowIso, run, tx } from "@/lib/db";
import { getJobForUser } from "../jobs/repo";

export const APPLICATION_STATUSES = [
  "SAVED", "READY_TO_APPLY", "APPLIED", "FOLLOW_UP_DUE", "RESPONSE_RECEIVED", "INTERVIEW", "OFFER", "REJECTED", "CLOSED",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const STATUS_LABEL: Record<ApplicationStatus, string> = {
  SAVED: "Saved", READY_TO_APPLY: "Ready to apply", APPLIED: "Applied", FOLLOW_UP_DUE: "Follow-up due",
  RESPONSE_RECEIVED: "Response received", INTERVIEW: "Interview", OFFER: "Offer", REJECTED: "Rejected", CLOSED: "Closed",
};

const PRE_APPLY = new Set<ApplicationStatus>(["SAVED", "READY_TO_APPLY"]);
export const FOLLOW_UP_DAYS = 7;

export interface ApplicationRow {
  id: number;
  user_id: number;
  job_id: number;
  status: ApplicationStatus;
  applied_at: string | null;
  application_source: string | null;
  application_url: string | null;
  resume_id: number | null;
  contact_id: number | null;
  notes: string | null;
  last_contact_at: string | null;
  next_follow_up_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ApplicationWithJob = ApplicationRow & {
  title: string;
  company_name: string;
  job_status: string;
  apply_url: string;
  source: string;
};

const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();

function event(appId: number, userId: number, type: string, from: string | null, to: string | null, note: string | null = null) {
  run(
    "INSERT INTO application_events (application_id, user_id, type, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?)",
    appId, userId, type, from, to, note, nowIso(),
  );
}

export const getApplication = (userId: number, appId: number) =>
  get<ApplicationRow>("SELECT * FROM applications WHERE id = ? AND user_id = ?", appId, userId);

export const getApplicationForJob = (userId: number, jobId: number) =>
  get<ApplicationRow>("SELECT * FROM applications WHERE job_id = ? AND user_id = ?", jobId, userId);

/** Saves a job to the tracker. Idempotent: saving twice returns the same application. */
export function saveJob(userId: number, jobId: number, status: "SAVED" | "READY_TO_APPLY" = "SAVED"): ApplicationRow {
  if (!getJobForUser(jobId, userId)) throw new Error("Job not found");
  return tx(() => {
    const existing = getApplicationForJob(userId, jobId);
    if (existing) return existing;
    const now = nowIso();
    const { lastId } = run(
      "INSERT INTO applications (user_id, job_id, status, created_at, updated_at) VALUES (?,?,?,?,?)",
      userId, jobId, status, now, now,
    );
    event(lastId, userId, "CREATED", null, status);
    return getApplication(userId, lastId)!;
  });
}

export interface MarkAppliedInput {
  appliedAt?: string; // ISO date; defaults to now
  source?: string;
  resumeId?: number | null;
  notes?: string | null;
}

/**
 * Called only when the candidate says "I've applied" (never on clicking the external link).
 * One application per user+job: a second call doesn't create a duplicate, and doesn't move a later stage backwards.
 */
export function markApplied(userId: number, jobId: number, input: MarkAppliedInput = {}): { app: ApplicationRow; created: boolean; message: string } {
  const job = getJobForUser(jobId, userId);
  if (!job) throw new Error("Job not found");
  return tx(() => {
    const existing = getApplicationForJob(userId, jobId);
    if (existing && !PRE_APPLY.has(existing.status)) {
      return { app: existing, created: false, message: `Already tracked as ${STATUS_LABEL[existing.status].toLowerCase()}${existing.applied_at ? ` (applied ${existing.applied_at.slice(0, 10)})` : ""}.` };
    }
    const appliedAt = input.appliedAt ?? nowIso();
    const resumeId = input.resumeId && get("SELECT id FROM resumes WHERE id = ? AND user_id = ?", input.resumeId, userId) ? input.resumeId : null;
    const now = nowIso();
    const source = input.source || (job.source === "manual" ? "Company website" : `Original listing (${job.source})`);
    let id: number;
    if (existing) {
      id = existing.id;
      run(
        `UPDATE applications SET status = 'APPLIED', applied_at = ?, application_source = ?, application_url = ?, resume_id = ?,
           notes = COALESCE(?, notes), next_follow_up_at = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
        appliedAt, source, job.apply_url, resumeId, input.notes ?? null, addDays(appliedAt, FOLLOW_UP_DAYS), now, id, userId,
      );
      event(id, userId, "STATUS_CHANGED", existing.status, "APPLIED");
    } else {
      id = run(
        `INSERT INTO applications (user_id, job_id, status, applied_at, application_source, application_url, resume_id, notes,
           next_follow_up_at, created_at, updated_at) VALUES (?,?,'APPLIED',?,?,?,?,?,?,?,?)`,
        userId, jobId, appliedAt, source, job.apply_url, resumeId, input.notes ?? null, addDays(appliedAt, FOLLOW_UP_DAYS), now, now,
      ).lastId;
      event(id, userId, "CREATED", null, "APPLIED");
    }
    return { app: getApplication(userId, id)!, created: !existing, message: `Marked as applied. Follow-up suggested on ${addDays(appliedAt, FOLLOW_UP_DAYS).slice(0, 10)}.` };
  });
}

export function updateStatus(userId: number, appId: number, status: ApplicationStatus, note?: string | null): boolean {
  return tx(() => {
    const app = getApplication(userId, appId);
    if (!app) return false;
    if (app.status === status && !note) return true;
    const now = nowIso();
    const becameApplied = status === "APPLIED" && !app.applied_at;
    run(
      `UPDATE applications SET status = ?, updated_at = ?,
         applied_at = CASE WHEN ? THEN ? ELSE applied_at END,
         next_follow_up_at = CASE WHEN ? THEN ? WHEN ? IN ('RESPONSE_RECEIVED','INTERVIEW','OFFER','REJECTED','CLOSED') THEN NULL ELSE next_follow_up_at END
       WHERE id = ? AND user_id = ?`,
      status, now, becameApplied, now, becameApplied, addDays(now, FOLLOW_UP_DAYS), status, appId, userId,
    );
    event(appId, userId, app.status === status ? "NOTE" : "STATUS_CHANGED", app.status, status, note ?? null);
    if (status === "RESPONSE_RECEIVED" && note) {
      run("UPDATE applications SET last_contact_at = ? WHERE id = ?", now, appId);
    }
    return true;
  });
}

export function updateDetails(userId: number, appId: number, d: { notes: string | null; nextFollowUpAt: string | null; contactId: number | null }) {
  return (
    run(
      "UPDATE applications SET notes = ?, next_follow_up_at = ?, contact_id = ?, updated_at = ? WHERE id = ? AND user_id = ?",
      d.notes, d.nextFollowUpAt, d.contactId, nowIso(), appId, userId,
    ).changes > 0
  );
}

export function recordResponse(userId: number, appId: number, note: string) {
  return tx(() => {
    const app = getApplication(userId, appId);
    if (!app) return false;
    run(
      "INSERT INTO outreach_events (user_id, application_id, contact_id, channel, event, note, occurred_at) VALUES (?,?,?,?,?,?,?)",
      userId, appId, app.contact_id, "EMAIL", "REPLY_RECEIVED", note, nowIso(),
    );
    const next = ["APPLIED", "FOLLOW_UP_DUE", "SAVED", "READY_TO_APPLY"].includes(app.status) ? "RESPONSE_RECEIVED" : app.status;
    return updateStatus(userId, appId, next, note);
  });
}

/** APPLIED → FOLLOW_UP_DUE once the follow-up date passes. Plain update, no scheduler needed. */
export function refreshFollowUps(userId: number) {
  const due = all<{ id: number }>(
    "SELECT id FROM applications WHERE user_id = ? AND status = 'APPLIED' AND next_follow_up_at IS NOT NULL AND next_follow_up_at <= ?",
    userId, nowIso(),
  );
  tx(() => {
    for (const { id } of due) {
      run("UPDATE applications SET status = 'FOLLOW_UP_DUE', updated_at = ? WHERE id = ?", nowIso(), id);
      event(id, userId, "STATUS_CHANGED", "APPLIED", "FOLLOW_UP_DUE", "Follow-up date reached");
    }
  });
}

export function listApplications(userId: number): ApplicationWithJob[] {
  refreshFollowUps(userId);
  return all<ApplicationWithJob>(
    `SELECT a.*, j.title, j.company_name, j.status AS job_status, j.apply_url, j.source
     FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.user_id = ? ORDER BY a.updated_at DESC`,
    userId,
  );
}

export const deleteApplication = (userId: number, appId: number) => run("DELETE FROM applications WHERE id = ? AND user_id = ?", appId, userId).changes > 0;

export const deleteAllApplications = (userId: number) => run("DELETE FROM applications WHERE user_id = ?", userId).changes;

export const applicationEvents = (userId: number, appId: number) =>
  all<{ type: string; from_status: string | null; to_status: string | null; note: string | null; created_at: string }>(
    "SELECT type, from_status, to_status, note, created_at FROM application_events WHERE application_id = ? AND user_id = ? ORDER BY created_at DESC, id DESC",
    appId, userId,
  );
