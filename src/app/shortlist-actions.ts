"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { addSamples, removeSamples } from "@/features/shortlists/samples";
import { advance, createShortlist, markSent, requestIntro, respond } from "@/features/shortlists/service";

// ponytail: any signed-in user acts as the JobReach team on this local prototype; add a staff role before real use.

const Token = z.string().regex(/^[\w-]{24}$/);
const Id = z.coerce.number().int().positive();

export async function buildShortlistAction(fd: FormData) {
  const user = await requireUser();
  const jobId = Id.safeParse(fd.get("jobId"));
  if (!jobId.success) return;
  const res = createShortlist(user.id, jobId.data);
  revalidatePath("/radar");
  redirect(res.ok ? `/pipeline#${res.token}` : `/pipeline?error=${encodeURIComponent(res.message)}`);
}

export async function markSentAction(fd: FormData) {
  await requireUser();
  const id = Id.safeParse(fd.get("shortlistId"));
  if (id.success) markSent(id.data);
  revalidatePath("/pipeline");
}

const Advance = z.object({
  entryId: Id,
  to: z.enum(["INTERVIEWING", "HIRED", "CLOSED"]),
  salary: z.preprocess((v) => (v === "" || v == null ? null : String(v).replace(/[,\s]/g, "")), z.coerce.number().int().positive().max(1e10).nullable()),
  currency: z.enum(["INR", "USD", "EUR", "GBP", "CAD", "SGD"]).nullable().catch(null),
});

export async function advanceAction(fd: FormData) {
  await requireUser();
  const p = Advance.safeParse({ entryId: fd.get("entryId"), to: fd.get("to"), salary: fd.get("salary"), currency: fd.get("currency") });
  const res = p.success ? advance(p.data.entryId, p.data.to, p.data.salary, p.data.currency) : { ok: false, message: "Enter the salary as a whole number." };
  revalidatePath("/pipeline");
  if (!res.ok) redirect(`/pipeline?error=${encodeURIComponent(res.message)}`);
}

export async function samplesAction(fd: FormData) {
  await requireUser();
  if (fd.get("op") === "remove") removeSamples();
  else addSamples();
  revalidatePath("/", "layout");
}

/** The company, from its private link. No login: the unguessable token is the permission. */
export async function requestIntroAction(fd: FormData) {
  const t = Token.safeParse(fd.get("token"));
  const id = Id.safeParse(fd.get("entryId"));
  if (!t.success || !id.success || !rateLimit(`intro:${t.data}`, 20, 60 * 60 * 1000)) return;
  requestIntro(t.data, id.data);
  revalidatePath(`/s/${t.data}`);
}

/** The candidate, from their private link (or their chat). */
export async function respondAction(fd: FormData) {
  const t = Token.safeParse(fd.get("token"));
  if (!t.success || !rateLimit(`respond:${t.data}`, 10, 60 * 60 * 1000)) return;
  respond(t.data, fd.get("answer") === "yes");
  revalidatePath(`/i/${t.data}`);
  revalidatePath("/");
}
