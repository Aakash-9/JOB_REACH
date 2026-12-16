const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[code.toLowerCase()] ?? m;
  });
}

/** HTML (possibly entity-escaped, as Greenhouse sends it) → readable plain text with line breaks and "- " bullets. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  let s = html;
  if (/&lt;\/?[a-z]/i.test(s)) s = decodeEntities(s); // escaped HTML
  s = s
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<p(\s[^>]*)?>/gi, "\n") // HN-style text opens paragraphs without closing them
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|h[1-6]|ul|ol|tr|section)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  return s
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Lowercase, punctuation-free, single-spaced. */
export const normalizeKey = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

const TITLE_ABBR: Record<string, string> = { sr: "senior", jr: "junior", eng: "engineer", mgr: "manager", dev: "developer", swe: "software engineer" };

export const titleKey = (title: string) =>
  normalizeKey(title)
    .split(" ")
    .map((w) => TITLE_ABBR[w] ?? w)
    .join(" ");

const LEGAL_SUFFIX = /\b(inc|incorporated|llc|ltd|limited|pvt|private|corp|corporation|co|gmbh|plc|sa|ag|bv|oy|ab|technologies private limited)\b/g;

export const companyKey = (name: string | null | undefined) =>
  normalizeKey(name).replace(LEGAL_SUFFIX, " ").replace(/\s+/g, " ").trim();

/** Canonical form of a URL for duplicate detection: no tracking params, hash, trailing slash or "www.". */
export function canonicalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|ref$|source$|src$|gh_src$|lever-source|trk)/i.test(k)) u.searchParams.delete(k);
    }
    u.searchParams.sort();
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${path}${u.search}`.toLowerCase();
  } catch {
    return null;
  }
}

export function hostOf(raw: string | null | undefined): string | null {
  try {
    return raw ? new URL(raw).hostname.toLowerCase().replace(/^www\./, "") : null;
  } catch {
    return null;
  }
}

/** Finds a stated pay range like "$120,000 - $150,000", "₹12L–18L" or "$207K – $285K". Returns the quoted text only. */
export function findSalaryText(text: string): string | null {
  const m = text.match(
    /(?:[$€£₹]|USD|EUR|GBP|INR|CAD)\s?\d[\d,.]*\s?[kKmML]?(?:\s?(?:-|–|—|to)\s?(?:[$€£₹]|USD|EUR|GBP|INR|CAD)?\s?\d[\d,.]*\s?[kKmML]?)(?:\s?(?:per|\/)\s?(?:year|yr|annum|hour|hr|month))?/,
  );
  return m ? m[0].trim() : null;
}

export const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export const uniq = <T>(xs: T[]) => [...new Set(xs)];

/** Splits a comma/newline separated form field into trimmed unique values. */
export const splitList = (s: string | null | undefined) =>
  uniq(
    (s ?? "")
      .split(/[,\n]/)
      .map((x) => x.trim())
      .filter(Boolean),
  );
