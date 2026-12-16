"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { discoverBoardsFromPosts } from "@/features/radar/service";

export async function discoverBoardsAction() {
  const user = await requireUser();
  if (!rateLimit(`radar-discover:${user.id}`, 3, 60 * 60 * 1000)) return;
  await discoverBoardsFromPosts();
  revalidatePath("/radar");
}
