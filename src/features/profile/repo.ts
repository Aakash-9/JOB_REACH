import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { all, get, nowIso, parseJson, run, tx } from "@/lib/db";
import type { EmploymentType, WorkArrangement } from "../jobs/types";
import type { CandidateFacts } from "../matching/match";
import { findSkills } from "../matching/skills";

export interface Profile {
  userId: number;
  name: string;
  email: string;
  headline: string | null;
  skills: string[];
  yearsExperience: number | null;
  experienceLevel: string | null;
  preferredRoles: string[];
  preferredLocations: string[];
  workArrangements: WorkArrangement[];
  employmentTypes: EmploymentType[];
  minSalary: number | null;
  salaryCurrency: string | null;
  linkedinUrl: string | null;
  useResumeForMatching: boolean;
  useResumeForOutreach: boolean;
  /** May JobReach put an anonymised version of this profile on shortlists for companies? */
  openToShortlists: boolean;
}

interface ProfileRow {
  user_id: number;
  name: string;
  email: string;
  headline: string | null;
  skills: string | null;
  years_experience: number | null;
  experience_level: string | null;
  preferred_roles: string | null;
  preferred_locations: string | null;
  work_arrangements: string | null;
  employment_types: string | null;
  min_salary: number | null;
  salary_currency: string | null;
  linkedin_url: string | null;
  use_resume_for_matching: number | null;
  use_resume_for_outreach: number | null;
  open_to_shortlists: number | null;
}

export function getProfile(userId: number): Profile {
  const r = get<ProfileRow>(
    `SELECT u.id AS user_id, u.name, u.email, p.headline, p.skills, p.years_experience, p.experience_level, p.preferred_roles,
            p.preferred_locations, p.work_arrangements, p.employment_types, p.min_salary, p.salary_currency, p.linkedin_url,
            p.use_resume_for_matching, p.use_resume_for_outreach, p.open_to_shortlists
     FROM users u LEFT JOIN candidate_profiles p ON p.user_id = u.id WHERE u.id = ?`,
    userId,
  );
  if (!r) throw new Error("User not found");
  return {
    userId: r.user_id,
    name: r.name,
    email: r.email,
    headline: r.headline,
    skills: parseJson(r.skills, []),
    yearsExperience: r.years_experience,
    experienceLevel: r.experience_level,
    preferredRoles: parseJson(r.preferred_roles, []),
    preferredLocations: parseJson(r.preferred_locations, []),
    workArrangements: parseJson(r.work_arrangements, []),
    employmentTypes: parseJson(r.employment_types, []),
    minSalary: r.min_salary,
    salaryCurrency: r.salary_currency,
    linkedinUrl: r.linkedin_url,
    useResumeForMatching: r.use_resume_for_matching !== 0,
    useResumeForOutreach: r.use_resume_for_outreach === 1,
    openToShortlists: r.open_to_shortlists === 1,
  };
}

export type ProfileInput = Omit<Profile, "userId" | "email">;

export function saveProfile(userId: number, p: ProfileInput) {
  tx(() => {
    run("UPDATE users SET name = ? WHERE id = ?", p.name, userId);
    run(
      `INSERT INTO candidate_profiles (user_id, headline, skills, years_experience, experience_level, preferred_roles, preferred_locations,
         work_arrangements, employment_types, min_salary, salary_currency, linkedin_url, use_resume_for_matching, use_resume_for_outreach, open_to_shortlists, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (user_id) DO UPDATE SET headline = excluded.headline, skills = excluded.skills, years_experience = excluded.years_experience,
         experience_level = excluded.experience_level, preferred_roles = excluded.preferred_roles, preferred_locations = excluded.preferred_locations,
         work_arrangements = excluded.work_arrangements, employment_types = excluded.employment_types, min_salary = excluded.min_salary,
         salary_currency = excluded.salary_currency, linkedin_url = excluded.linkedin_url,
         use_resume_for_matching = excluded.use_resume_for_matching, use_resume_for_outreach = excluded.use_resume_for_outreach,
         open_to_shortlists = excluded.open_to_shortlists,
         updated_at = excluded.updated_at`,
      userId, p.headline, JSON.stringify(p.skills), p.yearsExperience, p.experienceLevel, JSON.stringify(p.preferredRoles),
      JSON.stringify(p.preferredLocations), JSON.stringify(p.workArrangements), JSON.stringify(p.employmentTypes), p.minSalary,
      p.salaryCurrency, p.linkedinUrl, p.useResumeForMatching, p.useResumeForOutreach, p.openToShortlists, nowIso(),
    );
  });
}

// ---------- resumes ----------

export interface ResumeRow {
  id: number;
  user_id: number;
  filename: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  extracted_text: string | null;
  is_active: number;
  created_at: string;
}

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
const RESUME_DIR = () => path.join(process.cwd(), "data", "resumes");

/** Validates by content (magic bytes), not by the browser-supplied type. Stores outside the public folder. */
export async function saveResume(userId: number, file: File): Promise<{ ok: boolean; message: string }> {
  if (!file || file.size === 0) return { ok: false, message: "Choose a file to upload." };
  if (file.size > MAX_RESUME_BYTES) return { ok: false, message: "The file is larger than 5 MB." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const isPdf = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  const isText = /\.(txt|md)$/i.test(file.name) && !bytes.subarray(0, 4096).includes(0);
  if (!isPdf && !isText) return { ok: false, message: "Upload a PDF or a plain-text (.txt / .md) resume." };

  let text: string | null = null;
  try {
    if (isPdf) {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      text = (await extractText(pdf, { mergePages: true })).text;
    } else {
      text = bytes.toString("utf8");
    }
  } catch {
    text = null; // still store the file; matching just won't use it
  }

  const dir = path.join(RESUME_DIR(), String(userId));
  await fs.mkdir(dir, { recursive: true });
  const storagePath = path.join(dir, `${crypto.randomUUID()}${isPdf ? ".pdf" : ".txt"}`);
  await fs.writeFile(storagePath, bytes, { mode: 0o600 });
  const safeName = file.name.replace(/[^\w.\- ()]/g, "_").slice(0, 120);
  tx(() => {
    run("UPDATE resumes SET is_active = 0 WHERE user_id = ?", userId);
    run(
      "INSERT INTO resumes (user_id, filename, mime_type, size_bytes, storage_path, extracted_text, is_active, created_at) VALUES (?,?,?,?,?,?,1,?)",
      userId, safeName, isPdf ? "application/pdf" : "text/plain", file.size, storagePath, text?.slice(0, 200_000) ?? null, nowIso(),
    );
  });
  const found = text ? findSkills(text).length : 0;
  return {
    ok: true,
    message: text ? `Resume saved. ${found} recognised skill${found === 1 ? "" : "s"} found in it.` : "Resume saved, but its text couldn't be read (scanned PDF?). Matching will use your profile only.",
  };
}

export const listResumes = (userId: number) =>
  all<Omit<ResumeRow, "extracted_text" | "storage_path">>(
    "SELECT id, user_id, filename, mime_type, size_bytes, is_active, created_at FROM resumes WHERE user_id = ? ORDER BY created_at DESC",
    userId,
  );

export const activeResume = (userId: number) =>
  get<ResumeRow>("SELECT * FROM resumes WHERE user_id = ? AND is_active = 1 ORDER BY created_at DESC LIMIT 1", userId);

export async function deleteResume(userId: number, resumeId: number) {
  const r = get<ResumeRow>("SELECT * FROM resumes WHERE id = ? AND user_id = ?", resumeId, userId);
  if (!r) return false;
  run("DELETE FROM resumes WHERE id = ? AND user_id = ?", resumeId, userId);
  await fs.rm(r.storage_path, { force: true });
  return true;
}

/** What matching may use. Resume skills count only if the candidate allows it. */
export function candidateFacts(userId: number): { facts: CandidateFacts; profile: Profile } {
  const profile = getProfile(userId);
  const resume = profile.useResumeForMatching ? activeResume(userId) : undefined;
  return {
    profile,
    facts: {
      profileSkills: profile.skills,
      resumeSkills: resume?.extracted_text ? findSkills(resume.extracted_text) : [],
      yearsExperience: profile.yearsExperience,
      preferredRoles: profile.preferredRoles,
      preferredLocations: profile.preferredLocations,
      workArrangements: profile.workArrangements,
      employmentTypes: profile.employmentTypes,
      minSalary: profile.minSalary,
      salaryCurrency: profile.salaryCurrency,
    },
  };
}

/** Deletes everything the user created, including uploaded files. */
export async function deleteAccount(userId: number) {
  const files = all<{ storage_path: string }>("SELECT storage_path FROM resumes WHERE user_id = ?", userId);
  run("DELETE FROM users WHERE id = ?", userId); // cascades to every user-owned table
  await Promise.all(files.map((f) => fs.rm(f.storage_path, { force: true })));
  await fs.rm(path.join(RESUME_DIR(), String(userId)), { recursive: true, force: true });
}
