// ponytail: in-memory fixed window, fine for one local process; move to Redis/DB if you run several instances.
const hits = new Map<string, { count: number; resetAt: number }>();

/** Returns true if the action is allowed, false once `limit` is used up for this window. */
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count++;
  return true;
}
