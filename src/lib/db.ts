import "server-only";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

// ponytail: node:sqlite (built into Node 22.13+/24) = zero native deps, zero setup. Swap for Postgres if you need multiple servers.

type Param = string | number | bigint | null | undefined | boolean;

function open(file: string): DatabaseSync {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  migrate(db);
  return db;
}

function migrate(db: DatabaseSync) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const dir = path.join(process.cwd(), "migrations");
  const done = new Set(db.prepare("SELECT name FROM schema_migrations").all().map((r) => String(r.name)));
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    db.exec("BEGIN");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(file, nowIso());
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}

// One connection per process; survives Next.js dev hot reloads.
const g = globalThis as { __jobreachDb?: DatabaseSync };

export function db(): DatabaseSync {
  if (!g.__jobreachDb) {
    g.__jobreachDb = open(process.env.DATABASE_PATH || path.join(process.cwd(), "data", "jobreach.db"));
  }
  return g.__jobreachDb;
}

/** Tests only: start from an empty in-memory database. */
export function resetDbForTests() {
  g.__jobreachDb?.close();
  g.__jobreachDb = open(":memory:");
}

const bind = (params: Param[]): SQLInputValue[] =>
  params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p));

export function all<T>(sql: string, ...params: Param[]): T[] {
  // node:sqlite rows have a null prototype, which React refuses to pass to client components
  return db().prepare(sql).all(...bind(params)).map((r) => ({ ...r })) as T[];
}

export function get<T>(sql: string, ...params: Param[]): T | undefined {
  const row = db().prepare(sql).get(...bind(params));
  return (row ? { ...row } : undefined) as T | undefined;
}

export function run(sql: string, ...params: Param[]) {
  const r = db().prepare(sql).run(...bind(params));
  return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
}

let depth = 0;
/** Runs fn in a transaction (nested calls join the outer one). */
export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn();
  db().exec("BEGIN IMMEDIATE");
  depth++;
  try {
    const result = fn();
    db().exec("COMMIT");
    return result;
  } catch (e) {
    db().exec("ROLLBACK");
    throw e;
  } finally {
    depth--;
  }
}

export const nowIso = () => new Date().toISOString();

export const parseJson = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
