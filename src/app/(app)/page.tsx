import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { listApplications, refreshFollowUps } from "@/features/applications/service";
import { activeResume, getProfile } from "@/features/profile/repo";
import { requestsFor } from "@/features/shortlists/service";
import { Chat } from "./chat";

export default async function Home() {
  const user = await requireUser();
  refreshFollowUps(user.id);
  const due = listApplications(user.id).filter((a) => a.status === "FOLLOW_UP_DUE").length;
  const profile = getProfile(user.id);
  const resume = activeResume(user.id);
  const requests = requestsFor(user.id);
  return (
    <>
      {requests.map((r) => (
        <Link key={r.token} href={`/i/${r.token}`} className="mx-auto mb-3 flex max-w-3xl items-center gap-2 rounded-xl bg-card px-4 py-3 text-sm shadow-card">
          <span className="size-2 rounded-full bg-amber" />
          <span><b className="font-medium">{r.company}</b> wants to meet you for {r.title}. Say yes or not now →</span>
        </Link>
      ))}
      {due > 0 && (
        <Link href="/applications" className="mx-auto mb-4 block max-w-3xl rounded-lg bg-accent-soft px-4 py-2 text-sm text-accent-strong">
          {due} follow-up{due === 1 ? " is" : "s are"} due. A week has passed without a reply →
        </Link>
      )}
      <Chat firstName={profile.name.split(" ")[0]} roles={profile.preferredRoles} places={profile.preferredLocations} resumeName={resume?.filename ?? null} />
    </>
  );
}
