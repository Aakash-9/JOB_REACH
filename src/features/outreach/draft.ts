import { normalizeKey } from "@/lib/text";
import type { ContactCategory } from "../contacts/rank";
import { findSkills } from "../matching/skills";

// Drafts are built only from facts the candidate gave us. Anything not in OutreachFacts can't appear in a draft.

export interface OutreachFacts {
  candidate: {
    name: string;
    email: string;
    headline: string | null;
    yearsExperience: number | null;
    linkedinUrl: string | null;
    /** Skills from the profile, plus the resume when the candidate allows resume use for outreach. */
    skills: string[];
  };
  job: { title: string; company: string; listingUrl: string; requirementSkills: string[] };
  application: { appliedAt: string | null; source: string | null } | null;
  contact: { name: string | null; title: string | null; category: ContactCategory } | null;
  isFollowUp: boolean;
  /** Pitch emails only: a sentence from the posting about the company, and lines from the candidate's own resume. */
  pitch?: { companyLine: string | null; evidence: { skill: string; line: string }[]; seenOn: string | null };
}

export const LINKEDIN_NOTE_LIMIT = 300;

const firstName = (n: string | null) => n?.trim().split(/\s+/)[0] ?? null;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/** Job requirements the candidate's own information shows. Max 3, in the job's order. */
export function relevantSkills(f: OutreachFacts): string[] {
  const mine = new Set(f.candidate.skills.map(normalizeKey));
  return f.job.requirementSkills.filter((s) => mine.has(normalizeKey(s))).slice(0, 3);
}

export function buildEmailDraft(f: OutreachFacts): { subject: string; body: string } {
  const { candidate: c, job, application: app, contact } = f;
  const isPerson = !!contact?.name;
  const greeting = isPerson ? `Hi ${firstName(contact!.name)},` : contact ? `Hello ${job.company} recruiting team,` : "Hello,";
  const skills = relevantSkills(f);

  const paras: string[] = [];
  if (f.isFollowUp && app?.appliedAt) {
    paras.push(`I'm following up on my application for the ${job.title} role at ${job.company}, which I submitted on ${fmtDate(app.appliedAt)}.`);
  } else if (app?.appliedAt) {
    paras.push(`I recently applied for the ${job.title} role at ${job.company} (submitted on ${fmtDate(app.appliedAt)}${app.source ? ` through ${app.source.replace(/^Original listing \((.*)\)$/, "the $1 listing")}` : ""}).`);
  } else {
    paras.push(`I'm writing about the ${job.title} role at ${job.company}.`);
  }

  const about: string[] = [];
  if (c.headline) about.push(`My background: ${c.headline.replace(/\.$/, "")}.`);
  if (skills.length) about.push(`The role calls for ${list(skills)}, which I've worked with.`);
  if (c.yearsExperience != null && c.yearsExperience > 0) about.push(`I have ${c.yearsExperience} year${c.yearsExperience === 1 ? "" : "s"} of experience.`);
  if (about.length) paras.push(about.join(" "));

  paras.push(
    isPerson
      ? "If you're involved in hiring for this role, I'd appreciate it if you could take a look at my application. If not, I'd be grateful if you could point me to the right person."
      : "Could you please pass my application to the team hiring for this role? I'd appreciate their consideration.",
  );
  paras.push(`Role: ${job.listingUrl}`);

  const signoff = ["Thank you for your time,", c.name, c.email, c.linkedinUrl].filter(Boolean).join("\n");
  const subject = f.isFollowUp ? `Following up: ${job.title} application (${c.name})` : `${app?.appliedAt ? "Application" : "Interest"}: ${job.title} (${c.name})`;
  return { subject, body: [greeting, ...paras, signoff].join("\n\n") };
}

export function buildLinkedInDraft(f: OutreachFacts): { body: string } {
  const { candidate: c, job, application: app, contact } = f;
  const hi = contact?.name ? `Hi ${firstName(contact.name)}, ` : "Hi, ";
  const applied = app?.appliedAt ? `I applied for the ${job.title} role at ${job.company} on ${fmtDate(app.appliedAt)}.` : `I'm interested in the ${job.title} role at ${job.company}.`;
  const skills = relevantSkills(f).slice(0, 2);
  const skillLine = skills.length ? ` I work with ${list(skills)}.` : "";
  const ask = " I'd value connecting, and would be grateful if you could take a look at my application.";
  const sign = ` – ${firstName(c.name)}`;
  let body = hi + applied + skillLine + ask + sign;
  if (body.length > LINKEDIN_NOTE_LIMIT) body = hi + applied + ask + sign;
  if (body.length > LINKEDIN_NOTE_LIMIT) body = body.slice(0, LINKEDIN_NOTE_LIMIT - 1) + "…";
  return { body };
}

/**
 * Fact check for any draft text (template, AI, or edited by the user). Flags:
 * skills the candidate's information doesn't show, year counts that don't match the profile,
 * implied prior relationships, false urgency, and a missing job title / company.
 */
export function checkDraftClaims(text: string, f: OutreachFacts): string[] {
  const issues: string[] = [];
  // Quoted posting text and the candidate's own resume lines are facts by definition; check only the rest.
  const quoted = [f.pitch?.companyLine, ...(f.pitch?.evidence ?? []).map((e) => e.line)].filter((x): x is string => !!x);
  text = quoted.reduce((t, q) => t.split(q).join(" "), text);
  // Allowed: the candidate's skills, words in their own headline, and the job title itself ("React Native Engineer").
  const mine = new Set(
    [...f.candidate.skills, ...findSkills(f.candidate.headline ?? ""), ...findSkills(`${f.job.title} ${f.job.company}`)].map(normalizeKey),
  );
  const unsupported = findSkills(text).filter((s) => !mine.has(normalizeKey(s)));
  if (unsupported.length) issues.push(`Mentions ${list(unsupported)}, which your profile${f.candidate.skills.length ? " and resume don't" : " doesn't"} show.`);
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs?)\b/gi)) {
    if (f.candidate.yearsExperience == null || Number(m[1]) !== f.candidate.yearsExperience) {
      issues.push(`Says "${m[0]}", but your profile says ${f.candidate.yearsExperience ?? "nothing about years of experience"}.`);
      break;
    }
  }
  if (/as (we|I) discussed|great (speaking|talking|chatting) with you|following (up on )?our (call|conversation|chat)|when we (met|spoke)|you (told|mentioned to) me/i.test(text))
    issues.push("Implies a previous conversation with this person.");
  if (/\b(urgent(ly)?|asap|immediately|right away|last chance|deadline today|time[- ]sensitive)\b/i.test(text)) issues.push("Uses urgency language.");
  if (!text.toLowerCase().includes(f.job.company.toLowerCase())) issues.push(`Doesn't name the company (${f.job.company}).`);
  if (!f.job.title.startsWith("Open roles") && !normalizeKey(text).includes(normalizeKey(f.job.title).split(" ").slice(0, 3).join(" "))) issues.push(`Doesn't name the role (${f.job.title}).`);
  return issues;
}

const EMAIL_OK = /^[^\s@<>()"',;:]+@[a-z0-9.-]+\.[a-z]{2,24}$/i;

/** mailto: link for the user's own mail app. null if the address isn't a plain email. */
export function mailtoHref(to: string | null, subject: string, body: string): string | null {
  if (!to || !EMAIL_OK.test(to)) return null;
  const qs = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return `mailto:${encodeURIComponent(to).replace("%40", "@")}?${qs}`;
}

// ---------- pitch emails (first contact with the person hiring) ----------

const ACTION = /^(built|led|designed|developed|created|improved|reduced|increased|shipped|implemented|migrated|owned|launched|architected|optimi[sz]ed|scaled|automated|delivered|wrote|refactored|mentored|introduced|cut|grew|drove)\b/i;
const NOT_ABOUT_COMPANY = /equal opportunity|benefit|salary|compensation|visa|sponsor|apply|e-?mail|https?:|@|\||interview|resume|cv\b|we offer|perks|pto|insurance|401k|equity/i;

/** A sentence in the posting that says what the company does, in its own words. null when none reads cleanly. */
export function pickCompanyLine(description: string, company: string): string | null {
  const name = company.toLowerCase();
  const sentences = description
    .split(/\n+/)
    .flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z])/))
    .map((s) => s.trim().replace(/^[-•*·]\s*/, ""));
  return sentences.find((s) => s.length >= 40 && s.length <= 200 && /[.!]$/.test(s) && !NOT_ABOUT_COMPANY.test(s) && (/\b(we|we're|we are|our)\b/i.test(s) || s.toLowerCase().includes(name))) ?? null;
}

/** For each skill, the best line in the resume that shows it (action verbs and numbers first). Max 3. */
export function resumeEvidence(resumeText: string, skills: string[]): { skill: string; line: string }[] {
  const lines = resumeText
    .split(/\n|[•▪●◦]/)
    .map((l) => l.trim().replace(/^[-*·–]\s*/, "").replace(/\s+/g, " "))
    // A "Skills: A, B, C" list shows nothing about what the candidate did with them.
    .filter((l) => l.length >= 30 && l.length <= 240 && !/^(skills|technical skills|technologies|tech stack|tools)\b/i.test(l) && findSkills(l).length < 5);
  const used = new Set<string>();
  const out: { skill: string; line: string }[] = [];
  for (const skill of skills) {
    const key = normalizeKey(skill);
    const best = lines
      .filter((l) => !used.has(l) && findSkills(l).some((s) => normalizeKey(s) === key))
      .sort((a, b) => (ACTION.test(b) ? 2 : 0) + (/\d/.test(b) ? 1 : 0) - ((ACTION.test(a) ? 2 : 0) + (/\d/.test(a) ? 1 : 0)))[0];
    if (!best) continue;
    used.add(best);
    out.push({ skill, line: /[.!]$/.test(best) ? best : `${best}.` });
    if (out.length === 3) break;
  }
  return out;
}

/** First email to the person hiring: who I am, what caught my eye about the company, where I can help, and an ask. */
export function buildPitchEmail(f: OutreachFacts): { subject: string; body: string } {
  const { candidate: c, job } = f;
  const p = f.pitch ?? { companyLine: null, evidence: [], seenOn: null };
  const greeting = f.contact?.name ? `Hi ${firstName(f.contact.name)},` : `Hi ${job.company} team,`;
  const role = job.title.startsWith("Open roles") ? "one of your open roles" : `the ${job.title} role`;
  const years = c.yearsExperience != null && c.yearsExperience > 0 ? ` with ${c.yearsExperience} year${c.yearsExperience === 1 ? "" : "s"} of experience` : "";

  const paras = [`I'm ${c.name}${c.headline ? `, ${c.headline.replace(/\.$/, "")}` : ""}${years}. I saw your post for ${role} at ${job.company}${p.seenOn ? ` on ${p.seenOn}` : ""} and wanted to reach out to you directly.`];
  if (p.companyLine) paras.push(`What caught my attention: "${p.companyLine}"`);

  const skills = relevantSkills(f);
  if (p.evidence.length) {
    paras.push(["Where I think I can help:", ...p.evidence.map((e) => `- ${e.skill}: ${e.line}`)].join("\n"));
  } else if (skills.length) {
    paras.push(`The role calls for ${list(skills)}, which I work with day to day.`);
  }
  paras.push("I've attached my resume. Would you be open to a short call about the role?");

  const signoff = ["Thanks,", c.name, c.email, c.linkedinUrl].filter(Boolean).join("\n");
  return { subject: `${job.title.startsWith("Open roles") ? "Your open roles" : job.title} at ${job.company}: ${c.name}`, body: [greeting, ...paras, signoff].join("\n\n") };
}
