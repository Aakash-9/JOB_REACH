import "server-only";
import { all, get, nowIso, run, tx } from "@/lib/db";
import { getApplication, FOLLOW_UP_DAYS } from "../applications/service";
import { getContactForUser } from "../contacts/service";
import { getJobForUser } from "../jobs/repo";
import { extractRequirements } from "../matching/match";
import { findSkills } from "../matching/skills";
import { activeResume, getProfile } from "../profile/repo";
import { maybePolish } from "./ai";
import { buildEmailDraft, buildLinkedInDraft, type OutreachFacts } from "./draft";

export interface DraftRow {
  id: number;
  user_id: number;
  application_id: number;
  contact_id: number | null;
  channel: "EMAIL" | "LINKEDIN";
  subject: string | null;
  body: string;
  generated_by: "TEMPLATE" | "AI";
  status: "DRAFT" | "SENT";
  created_at: string;
  updated_at: string;
  sent_at: string | null;
}

/** Everything a draft may say, gathered from the candidate's own data. Resume skills only with consent. */
export function outreachFacts(userId: number, appId: number, contactId: number | null): OutreachFacts | null {
  const app = getApplication(userId, appId);
  if (!app) return null;
  const job = getJobForUser(app.job_id, userId);
  if (!job) return null;
  const profile = getProfile(userId);
  const resume = profile.useResumeForOutreach ? activeResume(userId) : undefined;
  const contact = contactId ? getContactForUser(userId, contactId) : undefined;
  const sent = get<{ n: number }>("SELECT COUNT(*) AS n FROM outreach_events WHERE user_id = ? AND application_id = ? AND event = 'SENT'", userId, appId)!.n;
  return {
    candidate: {
      name: profile.name,
      email: profile.email,
      headline: profile.headline,
      yearsExperience: profile.yearsExperience,
      linkedinUrl: profile.linkedinUrl,
      skills: [...new Set([...profile.skills, ...(resume?.extracted_text ? findSkills(resume.extracted_text) : [])])],
    },
    job: {
      title: job.title,
      company: job.company_name,
      listingUrl: job.listing_url,
      requirementSkills: extractRequirements(`${job.title}\n${job.description_text}`, profile.skills).map((r) => r.skill),
    },
    application: { appliedAt: app.applied_at, source: app.application_source },
    contact: contact ? { name: contact.name, title: contact.title, category: contact.category } : null,
    isFollowUp: sent > 0,
  };
}

/** Creates an email draft (and a LinkedIn note when the contact has a profile). Nothing is sent. */
export async function generateDrafts(userId: number, appId: number, contactId: number | null, useAi: boolean) {
  const facts = outreachFacts(userId, appId, contactId);
  if (!facts) return { ok: false, message: "Application not found." };
  const contact = contactId ? getContactForUser(userId, contactId) : undefined;
  const template = buildEmailDraft(facts);
  const { draft, by, note } = useAi ? await maybePolish(facts, template) : { draft: template, by: "TEMPLATE" as const, note: null };
  const now = nowIso();
  tx(() => {
    run(
      "INSERT INTO outreach_drafts (user_id, application_id, contact_id, channel, subject, body, generated_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      userId, appId, contactId, "EMAIL", draft.subject, draft.body, by, now, now,
    );
    if (contact?.profile_url || !contact) {
      run(
        "INSERT INTO outreach_drafts (user_id, application_id, contact_id, channel, subject, body, generated_by, created_at, updated_at) VALUES (?,?,?,?,NULL,?,?,?,?)",
        userId, appId, contactId, "LINKEDIN", buildLinkedInDraft(facts).body, "TEMPLATE", now, now,
      );
    }
  });
  return { ok: true, message: note ?? "Draft ready. Review and edit it before sending; JobReach never sends anything itself." };
}

export function updateDraft(userId: number, draftId: number, subject: string | null, body: string) {
  return run("UPDATE outreach_drafts SET subject = ?, body = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'DRAFT'", subject, body, nowIso(), draftId, userId).changes > 0;
}

export const deleteDraft = (userId: number, draftId: number) => run("DELETE FROM outreach_drafts WHERE id = ? AND user_id = ?", draftId, userId).changes > 0;

/**
 * The candidate confirms they sent the message themselves. Only then is it recorded.
 * `confirmed` must be explicitly true: a click on "Open in mail app" never calls this.
 */
export function markDraftSent(userId: number, draftId: number, confirmed: boolean): { ok: boolean; message: string } {
  if (confirmed !== true) return { ok: false, message: "Tick the box to confirm you actually sent this message." };
  return tx(() => {
    const d = get<DraftRow>("SELECT * FROM outreach_drafts WHERE id = ? AND user_id = ?", draftId, userId);
    if (!d) return { ok: false, message: "Draft not found." };
    if (d.status === "SENT") return { ok: true, message: "Already recorded as sent." };
    const now = nowIso();
    const next = new Date(Date.now() + FOLLOW_UP_DAYS * 86_400_000).toISOString();
    run("UPDATE outreach_drafts SET status = 'SENT', sent_at = ?, updated_at = ? WHERE id = ?", now, now, d.id);
    run(
      "INSERT INTO outreach_events (user_id, application_id, draft_id, contact_id, channel, event, occurred_at) VALUES (?,?,?,?,?,'SENT',?)",
      userId, d.application_id, d.id, d.contact_id, d.channel, now,
    );
    run(
      `UPDATE applications SET last_contact_at = ?, next_follow_up_at = ?, contact_id = COALESCE(?, contact_id), updated_at = ?,
         status = CASE WHEN status = 'FOLLOW_UP_DUE' THEN 'APPLIED' ELSE status END
       WHERE id = ? AND user_id = ?`,
      now, next, d.contact_id, now, d.application_id, userId,
    );
    return { ok: true, message: `Recorded as sent. Next follow-up suggested on ${next.slice(0, 10)}.` };
  });
}

export type DraftWithContext = DraftRow & { title: string; company_name: string; job_id: number; contact_name: string | null; contact_email: string | null; contact_profile: string | null };

const DRAFT_SELECT = `SELECT d.*, j.title, j.company_name, j.id AS job_id, c.name AS contact_name, c.email AS contact_email, c.profile_url AS contact_profile
  FROM outreach_drafts d JOIN applications a ON a.id = d.application_id JOIN jobs j ON j.id = a.job_id
  LEFT JOIN hiring_contacts c ON c.id = d.contact_id`;

export const listDrafts = (userId: number) => all<DraftWithContext>(`${DRAFT_SELECT} WHERE d.user_id = ? ORDER BY d.updated_at DESC, d.id DESC`, userId);

export const draftsForApplication = (userId: number, appId: number) =>
  all<DraftWithContext>(`${DRAFT_SELECT} WHERE d.user_id = ? AND d.application_id = ? ORDER BY d.created_at DESC, d.id DESC`, userId, appId);

export const outreachHistory = (userId: number, appId: number) =>
  all<{ event: string; channel: string; note: string | null; occurred_at: string; contact_name: string | null }>(
    `SELECT o.event, o.channel, o.note, o.occurred_at, c.name AS contact_name FROM outreach_events o
     LEFT JOIN hiring_contacts c ON c.id = o.contact_id WHERE o.user_id = ? AND o.application_id = ? ORDER BY o.occurred_at DESC`,
    userId, appId,
  );
