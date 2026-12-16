// What a company may see before both sides opt in: no name, email, phone, link or employer.

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const LINK = /\bhttps?:\/\/[^\s)\]]+|\bwww\.[^\s)\]]+|\blinkedin\.com\/[^\s)\]]+/gi;
const PHONEISH = /\+?\d[\d\s().-]{8,}\d/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Removes the candidate's name, emails, links and phone numbers from a line of their resume.
 * ponytail: an employer named inside a resume line is not detected; add an entity pass before real candidates use this.
 */
export function redact(text: string, name: string): string {
  let out = text
    .replace(EMAIL, "[email]")
    .replace(LINK, "[link]")
    .replace(PHONEISH, (m) => (m.replace(/\D/g, "").length >= 10 ? "[phone]" : m)); // keeps "2019 - 2023"
  for (const part of name.split(/\s+/).filter((p) => p.length >= 3 && !/^\(/.test(p))) {
    out = out.replace(new RegExp(`\\b${escape(part)}\\b`, "gi"), "[name]");
  }
  return out;
}

/** "Data Analyst at Acme · Pune" → "Data Analyst". */
export function anonHeadline(headline: string | null, name: string): string | null {
  if (!headline) return null;
  const h = redact(headline.split(/\s[·|]\s/)[0].replace(/\s+(?:at|@)\s+.+$/i, "").trim(), name);
  return h.length >= 3 ? h : null;
}

/** "Razorpay Software Private Limited" → "Razorpay". Display only; the stored name is unchanged. */
export const displayCompany = (name: string) =>
  name.replace(/,?\s+(?:(?:software|technologies|technology|solutions)\s+)?(?:private|pvt\.?)\s+(?:limited|ltd\.?)$|,?\s+(?:inc\.?|llc|ltd\.?|limited|gmbh|corp\.?)$/i, "").trim() || name;

export const LABELS = ["Candidate A", "Candidate B", "Candidate C"];

/** JobReach's fee: 10% of first-year base salary, refunded if the hire leaves within 90 days. */
export const FEE_RATE = 0.1;
export const REFUND_DAYS = 90;

export function feeFor(salary: number | null, hiredAt: string | null, now = Date.now()) {
  if (!salary) return null;
  const refundUntil = hiredAt ? new Date(Date.parse(hiredAt) + REFUND_DAYS * 86_400_000).toISOString() : null;
  return { amount: Math.round(salary * FEE_RATE), refundUntil, inRefundWindow: refundUntil ? Date.parse(refundUntil) > now : false };
}

export function money(n: number, currency: string | null) {
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency: currency || "USD", maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${currency ?? ""} ${n.toLocaleString("en-US")}`.trim();
  }
}
