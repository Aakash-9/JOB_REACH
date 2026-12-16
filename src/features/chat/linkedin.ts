/**
 * LinkedIn links for roles with no public email. These are LinkedIn's own search pages, opened in the candidate's
 * browser while they are signed in. JobReach never fetches LinkedIn, and never guesses a profile URL or a person.
 */
const search = (kind: "companies" | "people" | "content", q: string) =>
  `https://www.linkedin.com/search/results/${kind}/?keywords=${encodeURIComponent(q)}`;

export function linkedinLinks(company: string, role: string) {
  const c = `"${company.replace(/"/g, "")}"`;
  return {
    company: search("companies", company),
    recruiters: search("people", `${c} (recruiter OR "talent acquisition" OR "technical recruiter")`),
    hr: search("people", `${c} ("HR" OR "human resources" OR "people partner" OR "HR business partner")`),
    posts: `${search("content", `${company} hiring ${role}`)}&sortBy=%22date_posted%22`,
  };
}

/** Free LinkedIn accounts cap a connection note at 200 characters. */
export const NOTE_LIMIT = 200;

/** A connection note built only from the listing and skills the resume proves. Fits the free-account limit. */
export function connectNote(company: string, role: string, skills: string[]): string {
  const ask = " and applied on your site. Could you point me to the hiring manager? Thanks!";
  for (let n = Math.min(skills.length, 3); n >= 0; n--) {
    for (const r of [role, role.slice(0, 40).trim()]) {
      const work = n ? ` I work with ${n > 1 ? `${skills.slice(0, n - 1).join(", ")} and ${skills[n - 1]}` : skills[0]}` : " I'm interested";
      const note = `Hi, I saw ${company} is hiring a ${r}.${work}${ask}`;
      if (note.length <= NOTE_LIMIT) return note;
    }
  }
  return `Hi, I saw ${company} is hiring and applied on your site. Could you point me to the hiring manager? Thanks!`.slice(0, NOTE_LIMIT);
}
