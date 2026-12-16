"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { addEmailFromPost, findJobsForChat, recordChatEmailSent, type ChatResult } from "@/features/chat/service";
import { findSkills } from "@/features/matching/skills";
import { activeResume, saveResume } from "@/features/profile/repo";

export async function chatResumeAction(fd: FormData): Promise<{ ok: boolean; message: string; skills: string[] }> {
  const user = await requireUser();
  const file = fd.get("resume");
  if (!(file instanceof File)) return { ok: false, message: "Choose your resume file.", skills: [] };
  const res = await saveResume(user.id, file);
  if (!res.ok) return { ...res, skills: [] };
  const text = activeResume(user.id)?.extracted_text ?? "";
  return { ok: true, message: res.message, skills: findSkills(text) };
}

const FindInput = z.object({ role: z.string().trim().min(2).max(80), where: z.string().trim().max(80) });

export async function chatFindJobsAction(role: string, where: string): Promise<{ ok: true; result: ChatResult } | { ok: false; message: string }> {
  const user = await requireUser();
  const input = FindInput.safeParse({ role, where });
  if (!input.success) return { ok: false, message: "Tell me the role in a few words, like “Frontend Engineer”." };
  if (!rateLimit(`chat-search:${user.id}`, 30, 60 * 60 * 1000)) return { ok: false, message: "That's a lot of searches this hour. Try again in a bit." };
  try {
    return { ok: true, result: await findJobsForChat(user.id, input.data.role, input.data.where) };
  } catch (e) {
    log.error("chat_search_failed", { reason: (e as Error).message });
    return { ok: false, message: "Something went wrong while searching. Please try again." };
  }
}

const SentInput = z.object({
  jobId: z.number().int().positive(),
  contactId: z.number().int().positive(),
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(10_000),
});

export async function chatSentAction(jobId: number, contactId: number, subject: string, body: string) {
  const user = await requireUser();
  const input = SentInput.safeParse({ jobId, contactId, subject, body });
  if (!input.success) return { ok: false, message: "The email needs a subject and a body." };
  const res = recordChatEmailSent(user.id, input.data.jobId, input.data.contactId, input.data.subject, input.data.body);
  revalidatePath("/applications");
  return res;
}

const PostInput = z.object({
  jobId: z.number().int().positive(),
  text: z.string().trim().min(3).max(5_000),
  link: z.string().trim().max(500).url().startsWith("http").nullable(),
});

/** The candidate pasted a public hiring post (or just the email in it). JobReach reads only the pasted text, never the link. */
export async function chatPostEmailAction(jobId: number, text: string, link: string) {
  const user = await requireUser();
  const input = PostInput.safeParse({ jobId, text, link: link.trim() || null });
  if (!input.success) return { ok: false as const, message: "Paste the post text (or the email), and a full https link if you add one." };
  return addEmailFromPost(user.id, input.data.jobId, input.data.text, input.data.link);
}
