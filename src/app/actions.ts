"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { checkCredentials, createUser, endSession, requireUser, startSession } from "@/lib/auth";
import { log } from "@/lib/log";
import { mapLimit, parsePublicUrl } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { splitList } from "@/lib/text";
import {
  APPLICATION_STATUSES,
  deleteAllApplications,
  deleteApplication,
  getApplication,
  markApplied,
  recordResponse,
  saveJob,
  updateDetails,
  updateStatus,
} from "@/features/applications/service";
import { CONTACT_CATEGORIES } from "@/features/contacts/rank";
import { addManualContact, deleteOwnContact, discoverContacts, getContactForUser, saveProfileCandidate, type DiscoveryReport } from "@/features/contacts/service";
import { importJobFromUrl, setCompanyDomain } from "@/features/jobs/import";
import { getJobForUser } from "@/features/jobs/repo";
import { deleteSavedSearch, saveSearch } from "@/features/jobs/search";
import { SUGGESTED_BOARDS } from "@/features/jobs/suggested-boards";
import { listBoards, registerBoardsFromUrl, syncBoard, verifyJob } from "@/features/jobs/sync";
import { EMPLOYMENT_TYPES, WORK_ARRANGEMENTS } from "@/features/jobs/types";
import { canonicalSkill } from "@/features/matching/skills";
import { deleteDraft, generateDrafts, markDraftSent, updateDraft } from "@/features/outreach/service";
import { deleteAccount, deleteResume, saveProfile, saveResume } from "@/features/profile/repo";
import type { ActionState } from "@/components/client";

const ok = (message: string): ActionState => ({ ok: true, message });
const fail = (message: string): ActionState => ({ ok: false, message });
const id = z.coerce.number().int().positive();
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);
const fdObj = (fd: FormData) => Object.fromEntries([...fd.keys()].map((k) => [k, fd.getAll(k).length > 1 ? fd.getAll(k) : fd.get(k)]));

/** Wraps an action: any unexpected error becomes a visible message instead of a silent failure. */
async function guard(name: string, fn: () => Promise<ActionState>): Promise<ActionState> {
  try {
    return await fn();
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    log.error("action_failed", { action: name, error: (e as Error).message });
    return fail("Something went wrong. Nothing was changed; please try again.");
  }
}

const clientKey = async () => (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

// ---------------- auth ----------------

const Credentials = z.object({ email: z.string().trim().toLowerCase().email().max(200), password: z.string().min(8, "Use at least 8 characters.").max(200) });

export async function registerAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = Credentials.extend({ name: z.string().trim().min(1, "Enter your name.").max(100) }).safeParse(fdObj(fd));
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  if (!rateLimit(`register:${await clientKey()}`, 10, 60 * 60 * 1000)) return fail("Too many attempts. Try again later.");
  const user = createUser(parsed.data.email, parsed.data.name, parsed.data.password);
  if (!user) return fail("An account with this email already exists. Sign in instead.");
  await startSession(user.id);
  redirect("/profile?welcome=1");
}

export async function loginAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = Credentials.safeParse(fdObj(fd));
  if (!parsed.success) return fail("Enter your email and password.");
  if (!rateLimit(`login:${await clientKey()}:${parsed.data.email}`, 10, 15 * 60 * 1000)) return fail("Too many attempts. Wait 15 minutes.");
  const user = checkCredentials(parsed.data.email, parsed.data.password);
  if (!user) return fail("Email or password is incorrect.");
  await startSession(user.id);
  redirect("/");
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}

// ---------------- profile ----------------

const ProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  headline: optText(200),
  skills: z.string().max(2000).optional(),
  yearsExperience: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().min(0).max(60).nullable()),
  experienceLevel: z.preprocess((v) => (v === "" ? null : v), z.enum(["INTERN", "ENTRY", "MID", "SENIOR", "LEAD"]).nullable().optional()),
  preferredRoles: z.string().max(1000).optional(),
  preferredLocations: z.string().max(1000).optional(),
  workArrangements: z.union([z.string(), z.array(z.string())]).optional(),
  employmentTypes: z.union([z.string(), z.array(z.string())]).optional(),
  minSalary: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(0).max(100_000_000).nullable()),
  salaryCurrency: z.preprocess((v) => (v === "" ? null : v), z.string().trim().toUpperCase().length(3).nullable().optional()),
  linkedinUrl: optText(300),
  useResumeForMatching: z.string().optional(),
  useResumeForOutreach: z.string().optional(),
  openToShortlists: z.string().optional(),
});

const asArray = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

export async function saveProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const p = ProfileSchema.safeParse(fdObj(fd));
  if (!p.success) return fail(`Check "${p.error.issues[0].path.join(".")}": ${p.error.issues[0].message}`);
  const linkedin = p.data.linkedinUrl ? parsePublicUrl(p.data.linkedinUrl)?.toString() ?? null : null;
  if (p.data.linkedinUrl && !linkedin) return fail("The LinkedIn URL isn't a valid public URL.");
  saveProfile(user.id, {
    name: p.data.name,
    headline: p.data.headline,
    skills: splitList(p.data.skills).map(canonicalSkill).slice(0, 60),
    yearsExperience: p.data.yearsExperience,
    experienceLevel: p.data.experienceLevel ?? null,
    preferredRoles: splitList(p.data.preferredRoles).slice(0, 10),
    preferredLocations: splitList(p.data.preferredLocations).slice(0, 10),
    workArrangements: asArray(p.data.workArrangements).filter((x): x is (typeof WORK_ARRANGEMENTS)[number] => (WORK_ARRANGEMENTS as readonly string[]).includes(x) && x !== "UNKNOWN"),
    employmentTypes: asArray(p.data.employmentTypes).filter((x): x is (typeof EMPLOYMENT_TYPES)[number] => (EMPLOYMENT_TYPES as readonly string[]).includes(x) && x !== "UNKNOWN"),
    minSalary: p.data.minSalary,
    salaryCurrency: p.data.salaryCurrency ?? null,
    linkedinUrl: linkedin,
    useResumeForMatching: p.data.useResumeForMatching === "on",
    useResumeForOutreach: p.data.useResumeForOutreach === "on",
    openToShortlists: p.data.openToShortlists === "on",
  });
  revalidatePath("/", "layout");
  return ok("Profile saved.");
}

export async function uploadResumeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const file = fd.get("resume");
  if (!(file instanceof File)) return fail("Choose a file to upload.");
  return guard("upload_resume", async () => {
    const r = await saveResume(user.id, file);
    revalidatePath("/profile");
    return r;
  });
}

export async function deleteResumeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const rid = id.safeParse(fd.get("resumeId"));
  if (!rid.success) return fail("Invalid resume.");
  const done = await deleteResume(user.id, rid.data);
  revalidatePath("/profile");
  return done ? ok("Resume and its file deleted.") : fail("Resume not found.");
}

export async function deleteAllApplicationsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (fd.get("confirm") !== "DELETE") return fail('Type DELETE to confirm.');
  const n = deleteAllApplications(user.id);
  revalidatePath("/", "layout");
  return ok(`Deleted ${n} tracked application${n === 1 ? "" : "s"} with their drafts and history.`);
}

export async function deleteAccountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (fd.get("confirm") !== "DELETE") return fail('Type DELETE to confirm.');
  await endSession();
  await deleteAccount(user.id);
  redirect("/register");
}

// ---------------- job sources ----------------

export async function addBoardAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const url = z.string().trim().min(8).max(500).safeParse(fd.get("url"));
  if (!url.success) return fail("Paste a careers page or job board URL.");
  if (!rateLimit(`board:${user.id}`, 30, 60 * 60 * 1000)) return fail("Too many board additions this hour.");
  return guard("add_board", async () => {
    const r = await registerBoardsFromUrl(url.data, optText(100).parse(fd.get("company") ?? undefined) ?? undefined);
    revalidatePath("/sources");
    return { ok: r.ok, message: r.message };
  });
}

export async function addSuggestedBoardsAction(): Promise<ActionState> {
  await requireUser();
  return guard("add_suggested", async () => {
    const results = await mapLimit(SUGGESTED_BOARDS, 4, (url) => registerBoardsFromUrl(url));
    revalidatePath("/sources");
    const added = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok).map((r) => r.message);
    return { ok: added > 0, message: `Verified and added ${added} of ${SUGGESTED_BOARDS.length} boards.${failed.length ? ` Not added: ${failed.join(" ")}` : ""}` };
  });
}

export async function syncBoardAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireUser();
  const sid = id.safeParse(fd.get("sourceId"));
  const source = sid.success ? listBoards().find((b) => b.id === sid.data) : undefined;
  if (!source) return fail("Board not found.");
  return guard("sync_board", async () => {
    const r = await syncBoard(source);
    revalidatePath("/sources");
    return r;
  });
}

export async function saveSearchAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const name = z.string().trim().min(1).max(60).safeParse(fd.get("name"));
  if (!name.success) return fail("Give the search a name.");
  const params = z.string().max(2000).parse(fd.get("params") ?? "");
  saveSearch(user.id, name.data, Object.fromEntries(new URLSearchParams(params)));
  revalidatePath("/jobs");
  return ok(`Saved "${name.data}".`);
}

export async function deleteSavedSearchAction(fd: FormData) {
  const user = await requireUser();
  const sid = id.safeParse(fd.get("id"));
  if (sid.success) deleteSavedSearch(user.id, sid.data);
  revalidatePath("/jobs");
}

export async function importJobAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const url = z.string().trim().min(8).max(1000).safeParse(fd.get("url"));
  if (!url.success) return fail("Paste the job's URL.");
  if (!rateLimit(`import:${user.id}`, 40, 60 * 60 * 1000)) return fail("Too many imports this hour.");
  let jobId: number | undefined;
  const res = await guard("import_job", async () => {
    const r = await importJobFromUrl(user.id, url.data, { title: optText(200).parse(fd.get("title") ?? undefined) ?? undefined, company: optText(150).parse(fd.get("company") ?? undefined) ?? undefined });
    jobId = r.jobId;
    return { ok: r.ok, message: r.message };
  });
  if (jobId) redirect(`/jobs/${jobId}`);
  return res;
}

export async function verifyJobAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const job = getJobForUser(id.parse(fd.get("jobId")), user.id);
  if (!job) return fail("Job not found.");
  if (!rateLimit(`verify:${user.id}`, 60, 60 * 60 * 1000)) return fail("Too many checks this hour.");
  return guard("verify_job", async () => {
    const r = await verifyJob(job);
    revalidatePath(`/jobs/${job.id}`);
    return { ok: r.status !== "CLOSED", message: r.message };
  });
}

// ---------------- applications ----------------

export async function saveJobAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const jid = id.safeParse(fd.get("jobId"));
  if (!jid.success || !getJobForUser(jid.data, user.id)) return fail("Job not found.");
  const status = fd.get("status") === "READY_TO_APPLY" ? "READY_TO_APPLY" : "SAVED";
  const app = saveJob(user.id, jid.data, status);
  revalidatePath("/", "layout");
  return ok(app.status === status ? "Saved to your applications." : "Already in your applications.");
}

const AppliedSchema = z.object({
  jobId: id,
  appliedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  source: optText(100),
  resumeId: z.preprocess((v) => (v === "" || v == null ? null : v), id.nullable()),
  notes: optText(2000),
});

export async function markAppliedAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const p = AppliedSchema.safeParse(fdObj(fd));
  if (!p.success) return fail("Check the application date.");
  if (!getJobForUser(p.data.jobId, user.id)) return fail("Job not found.");
  const appliedAt = p.data.appliedOn ? new Date(`${p.data.appliedOn}T12:00:00Z`).toISOString() : undefined;
  if (appliedAt && Date.parse(appliedAt) > Date.now() + 86_400_000) return fail("The application date can't be in the future.");
  const r = markApplied(user.id, p.data.jobId, { appliedAt, source: p.data.source ?? undefined, resumeId: p.data.resumeId, notes: p.data.notes });
  revalidatePath("/", "layout");
  return { ok: true, message: r.message };
}

export async function updateStatusAction(fd: FormData) {
  const user = await requireUser();
  const appId = id.safeParse(fd.get("appId"));
  const status = z.enum(APPLICATION_STATUSES).safeParse(fd.get("status"));
  if (appId.success && status.success) updateStatus(user.id, appId.data, status.data);
  revalidatePath("/", "layout");
}

export async function updateApplicationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const p = z
    .object({
      appId: id,
      notes: optText(5000),
      nextFollowUp: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
      contactId: z.preprocess((v) => (v === "" || v == null ? null : v), id.nullable()),
    })
    .safeParse(fdObj(fd));
  if (!p.success) return fail("Check the follow-up date.");
  if (p.data.contactId && !getContactForUser(user.id, p.data.contactId)) return fail("Contact not found.");
  const done = updateDetails(user.id, p.data.appId, {
    notes: p.data.notes,
    nextFollowUpAt: p.data.nextFollowUp ? new Date(`${p.data.nextFollowUp}T09:00:00Z`).toISOString() : null,
    contactId: p.data.contactId,
  });
  revalidatePath("/", "layout");
  return done ? ok("Saved.") : fail("Application not found.");
}

export async function recordResponseAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const appId = id.safeParse(fd.get("appId"));
  const note = z.string().trim().min(1, "Describe the response.").max(3000).safeParse(fd.get("note"));
  if (!appId.success) return fail("Application not found.");
  if (!note.success) return fail(note.error.issues[0].message);
  const done = recordResponse(user.id, appId.data, note.data);
  revalidatePath("/", "layout");
  return done ? ok("Response recorded.") : fail("Application not found.");
}

export async function deleteApplicationAction(fd: FormData) {
  const user = await requireUser();
  const appId = id.safeParse(fd.get("appId"));
  if (appId.success) deleteApplication(user.id, appId.data);
  revalidatePath("/", "layout");
}

// ---------------- contacts ----------------

export type DiscoveryState = (DiscoveryReport & { ok: boolean; message?: string }) | null;

export async function discoverContactsAction(_: DiscoveryState, fd: FormData): Promise<DiscoveryState> {
  const user = await requireUser();
  const jid = id.safeParse(fd.get("jobId"));
  if (!jid.success) return { ok: false, steps: [], candidates: [], message: "Job not found." };
  if (!rateLimit(`discover:${user.id}`, 20, 60 * 60 * 1000)) return { ok: false, steps: [], candidates: [], message: "Contact discovery is limited to 20 runs an hour." };
  try {
    const report = await discoverContacts(user.id, jid.data);
    revalidatePath(`/jobs/${jid.data}`);
    return { ok: true, ...report };
  } catch (e) {
    log.error("discover_failed", { error: (e as Error).message });
    return { ok: false, steps: [], candidates: [], message: "Discovery failed unexpectedly. Nothing was saved." };
  }
}

const CandidateSchema = z.object({
  jobId: id,
  name: z.string().trim().min(2).max(100),
  title: z.string().trim().min(2).max(150),
  url: z.string().url().max(500),
  snippet: z.string().max(1000).default(""),
  category: z.enum(CONTACT_CATEGORIES),
});

export async function saveCandidateAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const p = CandidateSchema.safeParse(fdObj(fd));
  if (!p.success || !parsePublicUrl(p.data.url)) return fail("Invalid contact.");
  saveProfileCandidate(user.id, p.data.jobId, p.data);
  revalidatePath(`/jobs/${p.data.jobId}`);
  return ok("Saved as an unverified contact.");
}

const ManualContact = z
  .object({
    jobId: id,
    name: optText(100),
    title: optText(150),
    email: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().toLowerCase().email().max(200).optional()),
    profileUrl: optText(500),
    sourceUrl: z.string().trim().min(8, "Add where you found this contact (a URL).").max(500),
    category: z.enum(CONTACT_CATEGORIES),
  })
  .refine((v) => v.email || v.profileUrl, "Add an email or a profile URL.");

export async function addContactAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const p = ManualContact.safeParse(fdObj(fd));
  if (!p.success) return fail(p.error.issues[0].message);
  if (!parsePublicUrl(p.data.sourceUrl)) return fail("The source must be a public http(s) URL.");
  if (p.data.profileUrl && !parsePublicUrl(p.data.profileUrl)) return fail("The profile URL must be a public http(s) URL.");
  return guard("add_contact", async () => {
    const r = await addManualContact(user.id, p.data.jobId, { ...p.data, email: p.data.email ?? null });
    revalidatePath(`/jobs/${p.data.jobId}`);
    return r;
  });
}

export async function deleteContactAction(fd: FormData) {
  const user = await requireUser();
  const cid = id.safeParse(fd.get("contactId"));
  if (cid.success) deleteOwnContact(user.id, cid.data);
  revalidatePath("/", "layout");
}

export async function setCompanyDomainAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const job = getJobForUser(id.parse(fd.get("jobId")), user.id);
  if (!job?.company_id) return fail("This job has no known company.");
  const r = setCompanyDomain(job.company_id, String(fd.get("website") ?? ""));
  revalidatePath(`/jobs/${job.id}`);
  return r;
}

// ---------------- outreach ----------------

export async function generateDraftsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const appId = id.safeParse(fd.get("appId"));
  if (!appId.success || !getApplication(user.id, appId.data)) return fail("Track this job first.");
  const contactId = fd.get("contactId") ? id.safeParse(fd.get("contactId")) : null;
  if (contactId && (!contactId.success || !getContactForUser(user.id, contactId.data))) return fail("Contact not found.");
  if (!rateLimit(`draft:${user.id}`, 40, 60 * 60 * 1000)) return fail("Draft limit reached for this hour.");
  return guard("generate_drafts", async () => {
    const r = await generateDrafts(user.id, appId.data, contactId?.success ? contactId.data : null, fd.get("useAi") === "on");
    revalidatePath("/", "layout");
    return r;
  });
}

export async function updateDraftAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const p = z.object({ draftId: id, subject: optText(300), body: z.string().trim().min(1, "The message is empty.").max(10_000) }).safeParse(fdObj(fd));
  if (!p.success) return fail(p.error.issues[0].message);
  const done = updateDraft(user.id, p.data.draftId, p.data.subject, p.data.body);
  revalidatePath("/", "layout");
  return done ? ok("Edits saved.") : fail("This draft can't be edited (already sent, or not found).");
}

export async function markSentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const draftId = id.safeParse(fd.get("draftId"));
  if (!draftId.success) return fail("Draft not found.");
  const r = markDraftSent(user.id, draftId.data, fd.get("confirm") === "yes");
  revalidatePath("/", "layout");
  return r;
}

export async function deleteDraftAction(fd: FormData) {
  const user = await requireUser();
  const draftId = id.safeParse(fd.get("draftId"));
  if (draftId.success) deleteDraft(user.id, draftId.data);
  revalidatePath("/", "layout");
}
