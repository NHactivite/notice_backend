/**
 * qrPool.ts — Redis-backed QR token lifecycle manager.
 *
 * Token states (all scoped to a sessionId):
 *   AVAILABLE  → List  att:{sid}:available         (LPOP to allocate)
 *   ALLOCATED  → Hash  att:{sid}:allocated          field=token, value=JSON{volunteerId,at}
 *   USED       → Set   att:{sid}:used               (SADD after submission)
 *
 * Atomic allocation: LPOP is a single O(1) Redis command — no two callers
 * can receive the same token.
 */
import crypto from "crypto";
import { redis } from "./redis.js";

const P = (sid: string) => `att:${sid}`;

export const KEYS = {
  available:  (sid: string) => `${P(sid)}:available`,
  allocated:  (sid: string) => `${P(sid)}:allocated`,
  used:       (sid: string) => `${P(sid)}:used`,
  meta:       (sid: string) => `${P(sid)}:meta`,
};

/** Generate `count` cryptographically-secure hex tokens and push them into the available list. */
export async function mintTokens(sessionId: string, count: number): Promise<string[]> {
  if (!redis) throw new Error("Redis is not configured");
  if (count < 1 || count > 5000) throw new Error("count must be between 1 and 5000");

  const tokens = Array.from({ length: count }, () =>
    crypto.randomBytes(16).toString("hex")
  );

  // RPUSH so allocation (LPOP from left) gives tokens in insertion order,
  // making the list behave like a queue — no reordering between mints.
  await redis.rpush(KEYS.available(sessionId), ...tokens);
  return tokens;
}

export interface AllocatedQR {
  token: string;
  volunteerId: string;
  allocatedAt: number; // ms
}

/**
 * Atomically pop the next available token and record it as allocated.
 * Returns null when the pool is empty.
 */
export async function allocateNext(
  sessionId: string,
  volunteerId: string
): Promise<AllocatedQR | null> {
  if (!redis) throw new Error("Redis is not configured");

  // Release any previously held QR for this volunteer (LMOVE isn't needed
  // because we just move the old token back to available)
  await releaseVolunteer(sessionId, volunteerId);

  const token = await redis.lpop<string>(KEYS.available(sessionId));
  if (!token) return null;

  const payload: AllocatedQR = { token, volunteerId, allocatedAt: Date.now() };
  await redis.hset(KEYS.allocated(sessionId), { [token]: JSON.stringify(payload) });
  return payload;
}

/**
 * Return a volunteer's current QR (if any) back to the available pool.
 * Called when the volunteer clicks "Next QR" before the old one was submitted.
 */
export async function releaseVolunteer(sessionId: string, volunteerId: string): Promise<void> {
  if (!redis) return;

  // Scan the allocated hash for this volunteer's token
  const all = await redis.hgetall<Record<string, string>>(KEYS.allocated(sessionId));
  if (!all) return;

  for (const [token, raw] of Object.entries(all)) {
    try {
      const entry: AllocatedQR = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (entry.volunteerId === volunteerId) {
        // Check it hasn't already been used
        const isUsed = await redis.sismember(KEYS.used(sessionId), token);
        if (!isUsed) {
          await redis.rpush(KEYS.available(sessionId), token);
        }
        await redis.hdel(KEYS.allocated(sessionId), token);
        break;
      }
    } catch {
      // corrupted entry — remove it
      await redis.hdel(KEYS.allocated(sessionId), token);
    }
  }
}

/** Validate a token before submitting attendance. Returns the volunteer who held it. */
export async function validateToken(
  sessionId: string,
  token: string
): Promise<{ valid: boolean; volunteerId?: string; reason?: string }> {
  if (!redis) throw new Error("Redis is not configured");

  // Already used?
  const isUsed = await redis.sismember(KEYS.used(sessionId), token);
  if (isUsed) return { valid: false, reason: "Token already used" };

  // Currently allocated?
  const raw = await redis.hget<string>(KEYS.allocated(sessionId), token);
  if (!raw) {
    // Was it in the available list? This can happen if the volunteer moved on
    // before the student submitted — the token went back to available.
    // We allow submission because scanning != consuming.
    return { valid: true }; // volunteerId unknown (token was released back)
  }

  try {
    const entry: AllocatedQR = typeof raw === "string" ? JSON.parse(raw) : raw;
    return { valid: true, volunteerId: entry.volunteerId };
  } catch {
    return { valid: false, reason: "Corrupted token entry" };
  }
}

/**
 * Mark a token as permanently used.
 * Removes it from allocated (if still there) and adds to the used set.
 */
export async function markUsed(sessionId: string, token: string): Promise<void> {
  if (!redis) return;
  await Promise.all([
    redis.sadd(KEYS.used(sessionId), token),
    redis.hdel(KEYS.allocated(sessionId), token),
  ]);
}

/** Returns current pool counts. */
export async function poolStats(sessionId: string) {
  if (!redis) return { available: 0, allocated: 0, used: 0 };
  const [available, allocated, used] = await Promise.all([
    redis.llen(KEYS.available(sessionId)),
    redis.hlen(KEYS.allocated(sessionId)),
    redis.scard(KEYS.used(sessionId)),
  ]);
  return { available, allocated, used };
}

/** Get a volunteer's currently allocated QR (if any). */
export async function volunteerCurrentQR(
  sessionId: string,
  volunteerId: string
): Promise<AllocatedQR | null> {
  if (!redis) return null;
  const all = await redis.hgetall<Record<string, string>>(KEYS.allocated(sessionId));
  if (!all) return null;
  for (const [token, raw] of Object.entries(all)) {
    try {
      const entry: AllocatedQR = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (entry.volunteerId === volunteerId) return { ...entry, token };
    } catch { /* skip */ }
  }
  return null;
}

/**
 * Close a session: delete all Redis keys for this session.
 *
 * Token validity after close is enforced at the DB level (session.status === "closed").
 * There is no need to retain Redis state once the session is permanently closed —
 * permanent attendance records live in MongoDB (AttendanceRecord).
 */
export async function closePool(sessionId: string): Promise<void> {
  if (!redis) return;

  await redis.del(
    KEYS.available(sessionId),
    KEYS.allocated(sessionId),
    KEYS.used(sessionId),
    KEYS.meta(sessionId),
  );
}

/** List all allocated tokens and their volunteer info (for the admin dashboard). */
export async function listAllocated(sessionId: string): Promise<AllocatedQR[]> {
  if (!redis) return [];
  const all = await redis.hgetall<Record<string, string>>(KEYS.allocated(sessionId));
  if (!all) return [];
  return Object.entries(all).flatMap(([token, raw]) => {
    try {
      const entry: AllocatedQR = typeof raw === "string" ? JSON.parse(raw) : raw;
      return [{ ...entry, token }];
    } catch { return []; }
  });
}
