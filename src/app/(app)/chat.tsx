"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { chatFindJobsAction, chatPostEmailAction, chatResumeAction, chatSentAction } from "@/app/chat-actions";
import { ago, cx, input } from "@/components/ui";
import type { ChatJob, ChatResult } from "@/features/chat/service";
import { checkDraftClaims, mailtoHref } from "@/features/outreach/draft";
import { connectNote, linkedinLinks, NOTE_LIMIT } from "@/features/chat/linkedin";
import { VERDICT_LABEL } from "@/features/radar/signals";

// Chat: short lines, warm paper, ink bubbles for you, white bubbles for JobReach.

type Step = "role" | "where" | "resume" | "busy" | "done";
interface Msg { from: "elip" | "you" | "plain"; body: ReactNode }

const bubble = {
  elip: "max-w-[84%] self-start rounded-[19px_19px_19px_5px] bg-card px-4 py-2.5 shadow-card",
  you: "max-w-[84%] self-end rounded-[19px_19px_5px_19px] bg-ink px-4 py-2.5 text-paper",
  plain: "w-full",
};

function Arrow() {
  return (
    <svg viewBox="0 0 13 13" className="size-[13px] flex-none fill-none stroke-amber" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 6.5h9M7.5 3l3.5 3.5L7.5 10" />
    </svg>
  );
}

const inkBtn = "inline-flex min-h-11 items-center justify-center gap-2.5 rounded-xl bg-ink px-5 text-[15px] font-medium text-paper transition hover:bg-black disabled:opacity-40";
const lineBtn = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line bg-card px-4 text-[15px] text-ink transition hover:bg-panel";
const chip = "rounded-full border border-line bg-card px-3.5 py-1.5 text-sm transition hover:border-ink";

export function Chat({ firstName, roles, places, resumeName }: { firstName: string; roles: string[]; places: string[]; resumeName: string | null }) {
  const [msgs, setMsgs] = useState<Msg[]>([
    { from: "elip", body: <>Hi {firstName}. I&apos;ll find live roles, put the ones where the person hiring shared an email first, and draft your first note.</> },
    { from: "elip", body: "What do you want next?" },
  ]);
  const [step, setStep] = useState<Step>("role");
  const [role, setRole] = useState("");
  const [where, setWhere] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs, step]);

  const say = (...m: Msg[]) => setMsgs((prev) => [...prev, ...m]);

  function answerRole(r: string) {
    if (r.trim().length < 2) return;
    setRole(r.trim());
    setText("");
    say({ from: "you", body: r.trim() }, { from: "elip", body: "Got it. Where? A city, remote, or anywhere." });
    setStep("where");
  }

  function answerWhere(w: string) {
    setWhere(w.trim());
    setText("");
    say(
      { from: "you", body: w.trim() || "Anywhere" },
      { from: "elip", body: "Now your resume. I'll match your skills and quote your own experience in each note. It stays on this computer." },
    );
    setStep("resume");
  }

  async function search(roleNow = role, whereNow = where) {
    setStep("busy");
    const res = await chatFindJobsAction(roleNow, whereNow);
    say(res.ok ? { from: "plain", body: <Results r={res.result} /> } : { from: "elip", body: res.message });
    setStep("done");
  }

  async function submitResume(upload: File | null) {
    if (upload) {
      say({ from: "you", body: upload.name });
      setStep("busy");
      const fd = new FormData();
      fd.append("resume", upload);
      const res = await chatResumeAction(fd);
      if (!res.ok) {
        say({ from: "elip", body: res.message });
        setStep("resume");
        return;
      }
      say({
        from: "elip",
        body: res.skills.length ? (
          <>
            Read it. I see:
            <span className="mt-2 flex flex-wrap gap-1.5">
              {res.skills.slice(0, 16).map((s) => <span key={s} className="rounded-full bg-panel px-2.5 py-0.5 text-[13px]">{s}</span>)}
            </span>
          </>
        ) : (
          "I couldn't read text from that file. Scanned PDFs have none. I'll still look, but the matches will be rougher."
        ),
      });
    } else {
      say({ from: "you", body: `Use ${resumeName}` });
    }
    say({ from: "elip", body: "Reading new roles…" });
    await search();
  }

  function again() {
    setRole("");
    setWhere("");
    say({ from: "elip", body: "What should I look for this time?" });
    setStep("role");
  }

  return (
    <div className="mx-auto max-w-2xl pb-44">
      <div className="mb-5 flex items-center gap-2 text-sm text-muted">
        <span className="size-2 rounded-full bg-amber shadow-[0_0_0_4px_#f5a80033]" /> JobReach online
      </div>
      <div className="flex flex-col gap-2.5 text-[15.5px] leading-relaxed">
        {msgs.map((m, i) => <div key={i} className={bubble[m.from]}>{m.body}</div>)}
        {step === "busy" && (
          <div className={cx(bubble.elip, "flex items-center gap-1.5 py-3.5")} aria-label="JobReach is working">
            {[0, 150, 300].map((d) => <i key={d} className="size-[7px] animate-bounce rounded-full bg-muted" style={{ animationDelay: `${d}ms` }} />)}
          </div>
        )}
        <div ref={end} />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 bg-gradient-to-t from-paper via-paper to-transparent pt-8">
        <div className="mx-auto max-w-2xl px-5 pb-5">
          {step === "role" && <Composer value={text} onChange={setText} onSend={() => answerRole(text)} placeholder="A role, like Full Stack Engineer" chips={roles.length ? roles : ["Full Stack Engineer", "Software Engineer", "Frontend Engineer"]} onChip={answerRole} />}
          {step === "where" && <Composer value={text} onChange={setText} onSend={() => answerWhere(text)} placeholder="Bengaluru, remote, anywhere…" chips={[...new Set(["Bengaluru or remote", "Remote", ...places, "Anywhere"])]} onChip={answerWhere} />}
          {step === "resume" && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-card p-2 shadow-card">
              <label className={cx(lineBtn, "cursor-pointer border-dashed")}>
                <input type="file" accept=".pdf,.txt,.md,application/pdf,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="sr-only" />
                {file ? file.name : "Choose resume (PDF)"}
              </label>
              <button className={inkBtn} disabled={!file} onClick={() => submitResume(file)}>Start <Arrow /></button>
              {resumeName && <button className="px-2 text-sm text-muted underline-offset-2 hover:underline" onClick={() => submitResume(null)}>or use {resumeName}</button>}
            </div>
          )}
          {step === "done" && (
            <div className="flex flex-wrap gap-2">
              <button className={inkBtn} onClick={again}>Look for another role <Arrow /></button>
              <Link href="/applications" className={lineBtn}>Your applications</Link>
            </div>
          )}
          {step === "busy" && <p className="text-center text-sm text-muted">The first look reads a few job boards. It can take 20–30 seconds.</p>}
        </div>
      </div>
    </div>
  );
}

function Composer({ value, onChange, onSend, placeholder, chips, onChip }: { value: string; onChange: (v: string) => void; onSend: () => void; placeholder: string; chips: string[]; onChip: (v: string) => void }) {
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c) => <button key={c} onClick={() => onChip(c)} className={chip}>{c}</button>)}
      </div>
      <form className="flex gap-2 rounded-2xl bg-card p-2 shadow-card" onSubmit={(e) => { e.preventDefault(); onSend(); }}>
        <input autoFocus value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={80} className="min-w-0 flex-1 bg-transparent px-3 text-[15.5px] outline-none placeholder:text-faint" />
        <button className={inkBtn} aria-label="Send">Send <Arrow /></button>
      </form>
    </div>
  );
}

function Results({ r }: { r: ChatResult }) {
  const role = r.role;
  const mail = r.jobs.filter((j) => j.contact);
  const open = r.jobs.filter((j) => !j.contact);
  return (
    <div className="mt-3 space-y-3">
      <h2 className="text-[30px] leading-tight">
        {mail.length ? <>{mail.length === 1 ? "One" : mail.length} you can <em>write to.</em></> : open.length ? <>{open.length} hiring <em>now.</em></> : <>Nothing live <em>today.</em></>}
      </h2>
      <p className="text-muted">
        {mail.length
          ? "Live roles where the person hiring put an email in the post. Each note is drafted from the post and your resume. Read it, attach your resume, send it yourself."
          : open.length
            ? "None of these shared an email in the listing, and I won't guess one. Apply on the company's own site, or find the hiring post and give me the email."
            : `No live ${role} role matches right now. Try a broader role, or anywhere.`}
      </p>
      {r.notices.map((x) => <p key={x} className="text-xs text-faint">{x}</p>)}
      {mail.map((j) => <Pick key={j.jobId} j={j} />)}
      {mail.length > 0 && open.length > 0 && (
        <div className="pt-4">
          <h3 className="font-serif text-[22px]">Hiring now, <em>no email yet.</em></h3>
          <p className="text-sm text-muted">Live on the company&apos;s own board. Find who posted it and the note is ready.</p>
        </div>
      )}
      {open.map((j) => <Pick key={j.jobId} j={j} />)}
      {r.more > 0 && (
        <p className="pt-1 text-sm text-muted">
          {r.more} more {r.more === 1 ? "match" : "matches"}.{" "}
          <Link href={`/jobs?q=${encodeURIComponent(role)}`} className="text-ink underline underline-offset-2">See them all</Link>.
        </p>
      )}
    </div>
  );
}

const VERDICT_STYLE: Record<string, string> = {
  fresh: "bg-good-soft text-good",
  active: "bg-panel text-ink",
  unknown: "border border-line text-muted",
  aging: "bg-warn-soft text-warn",
  stale: "bg-bad-soft text-bad",
};

const FIT_STYLE: Record<string, string> = {
  "Strong fit": "bg-accent-soft text-accent-strong",
  Fit: "bg-panel text-ink",
  Stretch: "border border-line text-muted",
  "Low fit": "border border-line text-faint",
};

function Pick({ j: initial }: { j: ChatJob }) {
  const [j, setJ] = useState(initial);
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState(j.draft.subject);
  const [body, setBody] = useState(j.draft.body);
  const [sent, setSent] = useState<string | null>(j.sentAt ? `Sent ${ago(j.sentAt)}` : null);
  const [copied, setCopied] = useState(false);
  const issues = checkDraftClaims(`${subject}\n${body}`, j.facts);
  const email = j.contact?.email ?? "";
  const mailto = email ? mailtoHref(email, subject, body) : null;
  const gmail = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const where = j.location ? (j.location.length > 60 ? `${j.location.slice(0, 59)}…` : j.location) : null;

  async function markSent() {
    if (!j.contact) return;
    const res = await chatSentAction(j.jobId, j.contact.id, subject, body);
    if (res.ok) setSent(res.message);
    else alert(res.message);
  }

  return (
    <article className="rounded-[14px] bg-card p-4 shadow-card sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-medium leading-snug">{j.title}</h3>
          <p className="text-sm text-muted">{[j.company, where, `posted ${ago(j.postedAt)}`].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={cx("whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px]", FIT_STYLE[j.fit.label])} title={`Score ${j.fit.score}/100`}>{j.fit.label}</span>
      </div>

      <p className="mt-2.5 font-serif text-[17px] italic">{j.fit.reason}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
        <span className={cx("rounded-full px-2 py-px text-[12px]", VERDICT_STYLE[j.vacancy.verdict])}>{VERDICT_LABEL[j.vacancy.verdict]}</span>
        {j.vacancy.basis}.{j.vacancy.verdict === "fresh" && " Apply while it's new."}
        {j.vacancy.reasons.length > 0 && <span className="w-full text-faint">{j.vacancy.reasons.join(" ")}</span>}
      </p>
      {j.fit.missing.length > 0 && <p className="mt-1 text-sm text-muted">Check first: {j.fit.missing.join(", ")} {j.fit.missing.length === 1 ? "isn't" : "aren't"} in your resume.</p>}

      {j.contact ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-paper px-3 py-2 text-sm">
          <span className="text-muted">Write to</span>
          <span className="font-mono text-[13px]">{j.contact.email}</span>
          <span className="text-faint">· {j.contact.status.toLowerCase()}</span>
          {j.contact.evidenceUrl && <a href={j.contact.evidenceUrl} target="_blank" rel="noopener noreferrer" className="text-muted underline underline-offset-2 hover:text-ink">see the post</a>}
        </div>
      ) : (
        <FindEmail j={j} onFound={(found) => { setJ(found); setSubject(found.draft.subject); setBody(found.draft.body); setOpen(true); }} />
      )}

      {j.contact && <div className="mt-3 flex flex-wrap items-center gap-2">
        {sent ? (
          <span className="rounded-full bg-good-soft px-3 py-1 text-sm text-good">✓ {sent}</span>
        ) : (
          <button className={inkBtn} onClick={() => setOpen((o) => !o)}>{open ? "Hide the note" : "Read the note"} <Arrow /></button>
        )}
        <a href={j.listingUrl} target="_blank" rel="noopener noreferrer" className="px-2 text-sm text-muted underline-offset-2 hover:text-ink hover:underline">Original post ↗</a>
      </div>}

      {open && !sent && j.contact && (
        <div className="mt-4 space-y-2.5 border-t border-line pt-4">
          <p className="text-sm text-muted">To <span className="font-mono text-[13px] text-ink">{email}</span></p>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} className={input} aria-label="Subject" />
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={15} className={cx(input, "leading-relaxed")} aria-label="Note" />
          {issues.length > 0 ? (
            <ul className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">{issues.map((x) => <li key={x}>{x}</li>)}</ul>
          ) : (
            <p className="text-sm text-good">Every claim checks out against your resume and profile.</p>
          )}
          <p className="text-xs text-faint">Attach your resume before sending. JobReach never sends anything for you.</p>
          <div className="flex flex-wrap gap-2">
            <a href={gmail} target="_blank" rel="noopener noreferrer" className={inkBtn}>Open in Gmail <Arrow /></a>
            {mailto && <a href={mailto} className={lineBtn}>Mail app</a>}
            <button className={lineBtn} onClick={async () => { await navigator.clipboard.writeText(`${subject}\n\n${body}`); setCopied(true); }}>{copied ? "Copied" : "Copy"}</button>
            <button className={cx(lineBtn, "border-good text-good")} onClick={markSent}>I sent it</button>
          </div>
        </div>
      )}
    </article>
  );
}

/**
 * No public email in the listing. The candidate can apply on the company's own site, or look for the hiring post
 * themselves (LinkedIn opens in their own browser; JobReach never reads it) and paste the text or the email here.
 */
function FindEmail({ j, onFound }: { j: ChatJob; onFound: (j: ChatJob) => void }) {
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const role = j.title.replace(/\s*[(\[].*$/, "").slice(0, 60);
  const li = linkedinLinks(j.company, role);
  const note = connectNote(j.company, role, j.fit.matched);

  async function save() {
    setBusy(true);
    const res = await chatPostEmailAction(j.jobId, text, link);
    setBusy(false);
    if (res.ok) onFound({ ...j, contact: res.contact, facts: res.facts, draft: res.draft });
    else setMsg(res.message);
  }

  return (
    <div className="mt-3 space-y-2.5">
      <p className="rounded-xl bg-paper px-3 py-2 text-sm text-muted">No public email in this listing. I won&apos;t guess one.</p>
      <div className="flex flex-wrap items-center gap-2">
        <a href={j.applyUrl} target="_blank" rel="noopener noreferrer" className={inkBtn}>Apply on their site <Arrow /></a>
        <a href={li.posts} target="_blank" rel="noopener noreferrer" className={lineBtn}>Find the hiring post ↗</a>
        {!pasting && <button className="px-2 text-sm text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => setPasting(true)}>I found an email</button>}
      </div>
      <div className="rounded-xl border border-line px-3 py-2.5 text-sm">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-muted">Reach them on LinkedIn:</span>
          <a href={li.company} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-accent-strong">{j.company} page ↗</a>
          <a href={li.recruiters} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-accent-strong">Recruiters &amp; talent acquisition ↗</a>
          <a href={li.hr} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-accent-strong">HR ↗</a>
        </p>
        <p className="mt-2 font-serif italic text-ink">&ldquo;{note}&rdquo;</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <button className={lineBtn} onClick={async () => { await navigator.clipboard.writeText(note); setCopied(true); }}>{copied ? "Copied" : "Copy connect note"}</button>
          <span className="text-xs text-faint">{note.length}/{NOTE_LIMIT} characters. Opens LinkedIn&apos;s own search in your browser; JobReach never reads LinkedIn.</span>
        </div>
      </div>
      {pasting && (
        <div className="space-y-2 border-t border-line pt-3">
          <p className="text-sm text-muted">Paste the post, or just the line with the email. I only read what you paste.</p>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={5000} className={cx(input, "leading-relaxed")} placeholder={`We're hiring a ${role} at ${j.company}. DM me or write to …`} aria-label="Hiring post text" />
          <input value={link} onChange={(e) => setLink(e.target.value)} className={input} placeholder="Link to the post (optional, kept as your source)" aria-label="Post link" />
          {msg && <p className="text-sm text-warn">{msg}</p>}
          <button className={inkBtn} disabled={busy || text.trim().length < 3} onClick={save}>{busy ? "Checking…" : "Use this email"} <Arrow /></button>
        </div>
      )}
    </div>
  );
}
