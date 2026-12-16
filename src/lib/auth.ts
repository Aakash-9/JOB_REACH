import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { get, nowIso, run } from "./db";

const COOKIE = "jr_session";
const SESSION_DAYS = 30;

export interface User {
  id: number;
  email: string;
  name: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

const tokenHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export function createUser(email: string, name: string, password: string): User | null {
  if (get("SELECT id FROM users WHERE email = ?", email)) return null;
  const { lastId } = run("INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)", email, name, hashPassword(password), nowIso());
  return { id: lastId, email, name };
}

export function checkCredentials(email: string, password: string): User | null {
  const row = get<User & { password_hash: string }>("SELECT id, email, name, password_hash FROM users WHERE email = ?", email);
  if (!row) {
    hashPassword(password); // same work either way, so timing doesn't reveal which emails exist
    return null;
  }
  return verifyPassword(password, row.password_hash) ? { id: row.id, email: row.email, name: row.name } : null;
}

export async function startSession(userId: number) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  run("DELETE FROM sessions WHERE expires_at < ?", nowIso());
  run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)", tokenHash(token), userId, expires.toISOString());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) run("DELETE FROM sessions WHERE token_hash = ?", tokenHash(token));
  jar.delete(COOKIE);
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  return (
    get<User>(
      "SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
      tokenHash(token), nowIso(),
    ) ?? null
  );
}

/** Use in every page and server action that touches user data. */
export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}
