import type { EmploymentType, WorkArrangement } from "./types";

// Deterministic mapping of provider strings onto the internal enums. Unknown stays UNKNOWN: never guessed.

export function toWorkArrangement(...hints: (string | null | undefined)[]): WorkArrangement {
  for (const h of hints) {
    if (!h) continue;
    const s = h.toLowerCase();
    if (/\bhybrid\b/.test(s)) return "HYBRID";
    if (/\bremote\b|work from home|\bwfh\b|anywhere/.test(s)) return "REMOTE";
    if (/on-?site|in[- ]office|in[- ]person/.test(s)) return "ONSITE";
  }
  return "UNKNOWN";
}

export function toEmploymentType(...hints: (string | null | undefined)[]): EmploymentType {
  for (const h of hints) {
    if (!h) continue;
    const s = h.toLowerCase().replace(/[\s_-]+/g, "");
    if (/intern|apprentice|trainee/.test(s)) return "INTERNSHIP";
    if (/parttime/.test(s)) return "PART_TIME";
    if (/fulltime|permanent|regular/.test(s)) return "FULL_TIME";
    if (/contract|freelance|contractor/.test(s)) return "CONTRACT";
    if (/temporary|temp|seasonal|fixedterm/.test(s)) return "TEMPORARY";
  }
  return "UNKNOWN";
}

/** Only for explicit words in a title ("Intern", "Senior"); returns null otherwise. */
export function experienceFromTitle(title: string): string | null {
  const t = title.toLowerCase();
  if (/\bintern(ship)?\b/.test(t)) return "Internship";
  if (/\b(principal|staff|lead|head of|director)\b/.test(t)) return "Lead / Staff";
  if (/\b(senior|sr\.?)\b/.test(t)) return "Senior";
  if (/\b(junior|jr\.?|entry[- ]level|graduate|new grad)\b/.test(t)) return "Entry level";
  return null;
}

export const isoOrNull = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = typeof v === "number" ? new Date(v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Accepts only absolute http(s) URLs. */
export const httpUrlOrNull = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};
