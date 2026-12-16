import Link from "next/link";
import { redirect } from "next/navigation";
import { loginAction } from "@/app/actions";
import { ActionForm, Submit } from "@/components/client";
import { Field, input } from "@/components/ui";
import { currentUser } from "@/lib/auth";

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <>
      <h2 className="font-serif text-2xl">Sign in</h2>
      <ActionForm action={loginAction} className="mt-4 space-y-3">
        <Field title="Email">
          <input name="email" type="email" required autoComplete="email" className={input} />
        </Field>
        <Field title="Password">
          <input name="password" type="password" required autoComplete="current-password" className={input} />
        </Field>
        <Submit className="w-full rounded-xl bg-ink px-3 py-2.5 text-sm font-medium text-paper disabled:opacity-50" pendingText="Signing in…">
          Sign in
        </Submit>
      </ActionForm>
      <p className="mt-4 text-sm text-muted">
        New here?{" "}
        <Link href="/register" className="text-accent underline-offset-2 hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}
