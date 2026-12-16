import Link from "next/link";
import { redirect } from "next/navigation";
import { registerAction } from "@/app/actions";
import { ActionForm, Submit } from "@/components/client";
import { Field, input } from "@/components/ui";
import { currentUser } from "@/lib/auth";

export default async function RegisterPage() {
  if (await currentUser()) redirect("/");
  return (
    <>
      <h2 className="font-serif text-2xl">Create your account</h2>
      <p className="mt-1 text-sm text-muted">Stored only in this app&apos;s local database.</p>
      <ActionForm action={registerAction} className="mt-4 space-y-3">
        <Field title="Name">
          <input name="name" required autoComplete="name" className={input} />
        </Field>
        <Field title="Email">
          <input name="email" type="email" required autoComplete="email" className={input} />
        </Field>
        <Field title="Password" hint="At least 8 characters.">
          <input name="password" type="password" required minLength={8} autoComplete="new-password" className={input} />
        </Field>
        <Submit className="w-full rounded-xl bg-ink px-3 py-2.5 text-sm font-medium text-paper disabled:opacity-50" pendingText="Creating…">
          Create account
        </Submit>
      </ActionForm>
      <p className="mt-4 text-sm text-muted">
        Already have one?{" "}
        <Link href="/login" className="text-accent underline-offset-2 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
