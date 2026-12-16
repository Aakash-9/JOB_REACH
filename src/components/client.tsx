"use client";

import { useActionState, useMemo, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { checkDraftClaims, mailtoHref, type OutreachFacts } from "@/features/outreach/draft";
import { btn, btnPrimary, cx, input } from "./ui";

export type ActionState = { ok: boolean; message: string } | null;
type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

/** Submit button that disables itself while the form's action is running (real pending state, not a fake spinner). */
export function Submit({ children, className, pendingText, name, value }: { children: ReactNode; className?: string; pendingText?: string; name?: string; value?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" name={name} value={value} disabled={pending} className={className ?? btnPrimary} aria-busy={pending}>
      {pending ? (pendingText ?? "Working…") : children}
    </button>
  );
}

/** A form bound to a server action, showing the action's own success or error message. */
export function ActionForm({ action, children, className }: { action: Action; children: ReactNode; className?: string }) {
  const [state, formAction] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      {children}
      {state && (
        <p role="status" className={cx("mt-2 text-sm", state.ok ? "text-good" : "text-bad")}>
          {state.message}
        </p>
      )}
    </form>
  );
}

/** <select> that submits its form when changed. A visible button is kept for keyboard users. */
export function AutoSubmitSelect({ name, defaultValue, options, className }: { name: string; defaultValue: string; options: { value: string; label: string }[]; className?: string }) {
  return (
    <select name={name} defaultValue={defaultValue} className={className ?? input} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function CopyButton({ text, getText, label = "Copy" }: { text?: string; getText?: () => string; label?: string }) {
  const [state, setState] = useState<"idle" | "done" | "fail">("idle");
  return (
    <button
      type="button"
      className={btn}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(getText ? getText() : (text ?? ""));
          setState("done");
        } catch {
          setState("fail");
        }
        setTimeout(() => setState("idle"), 2000);
      }}
    >
      {state === "done" ? "Copied" : state === "fail" ? "Copy failed: select and copy manually" : label}
    </button>
  );
}

/**
 * Editable draft: edits are saved by a server action; copy and "open in mail app" use the text on screen;
 * the fact check re-runs as the candidate types.
 */
export function DraftEditor({
  draft,
  facts,
  to,
  saveAction,
  editable,
}: {
  draft: { id: number; channel: "EMAIL" | "LINKEDIN"; subject: string | null; body: string };
  facts: OutreachFacts | null;
  to: string | null;
  saveAction: Action;
  editable: boolean;
}) {
  const [subject, setSubject] = useState(draft.subject ?? "");
  const [body, setBody] = useState(draft.body);
  const [state, formAction] = useActionState(saveAction, null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const issues = useMemo(() => (facts ? checkDraftClaims(`${subject}\n${body}`, facts) : []), [facts, subject, body]);
  const mailto = draft.channel === "EMAIL" ? mailtoHref(to, subject, body) : null;
  const dirty = subject !== (draft.subject ?? "") || body !== draft.body;

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="draftId" value={draft.id} />
      {draft.channel === "EMAIL" && (
        <input name="subject" value={subject} onChange={(e) => setSubject(e.target.value)} readOnly={!editable} className={cx(input, "font-medium")} aria-label="Subject" />
      )}
      <textarea
        ref={bodyRef}
        name="body"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        readOnly={!editable}
        rows={draft.channel === "EMAIL" ? 13 : 5}
        className={cx(input, "font-sans leading-relaxed")}
        aria-label="Message"
      />
      {draft.channel === "LINKEDIN" && <p className={cx("text-xs", body.length > 300 ? "text-bad" : "text-faint")}>{body.length}/300 characters (LinkedIn connection note limit)</p>}
      {issues.length > 0 && (
        <ul className="rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">
          {issues.map((i) => (
            <li key={i}>Fact check: {i}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {editable && (
          <Submit className={btn} pendingText="Saving…">
            {dirty ? "Save edits" : "Saved"}
          </Submit>
        )}
        <CopyButton getText={() => (draft.channel === "EMAIL" ? `Subject: ${subject}\n\n${body}` : body)} label={draft.channel === "EMAIL" ? "Copy email" : "Copy message"} />
        {draft.channel === "EMAIL" &&
          (mailto ? (
            <a href={mailto} className={btn}>
              Open in mail app
            </a>
          ) : (
            <span className="text-xs text-faint">No published email for this contact: copy the text instead.</span>
          ))}
        {state && <span className={cx("text-sm", state.ok ? "text-good" : "text-bad")}>{state.message}</span>}
      </div>
    </form>
  );
}
