"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.KEYS = void 0;
exports.mintTokens = mintTokens;
exports.allocateNext = allocateNext;
exports.releaseVolunteer = releaseVolunteer;
exports.validateToken = validateToken;
exports.markUsed = markUsed;
exports.poolStats = poolStats;
exports.volunteerCurrentQR = volunteerCurrentQR;
exports.closePool = closePool;
exports.listAllocated = listAllocated;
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
const crypto_1 = __importDefault(require("crypto"));
const redis_js_1 = require("./redis.js");
const P = (sid) => `att:${sid}`;
exports.KEYS = {
    available: (sid) => `${P(sid)}:available`,
    allocated: (sid) => `${P(sid)}:allocated`,
    used: (sid) => `${P(sid)}:used`,
    meta: (sid) => `${P(sid)}:meta`,
};
/** Generate `count` cryptographically-secure hex tokens and push them into the available list. */
async function mintTokens(sessionId, count) {
    if (!redis_js_1.redis)
        throw new Error("Redis is not configured");
    if (count < 1 || count > 5000)
        throw new Error("count must be between 1 and 5000");
    const tokens = Array.from({ length: count }, () => crypto_1.default.randomBytes(16).toString("hex"));
    // RPUSH so allocation (LPOP from left) gives tokens in insertion order,
    // making the list behave like a queue — no reordering between mints.
    await redis_js_1.redis.rpush(exports.KEYS.available(sessionId), ...tokens);
    return tokens;
}
/**
 * Atomically pop the next available token and record it as allocated.
 * Returns null when the pool is empty.
 */
async function allocateNext(sessionId, volunteerId) {
    if (!redis_js_1.redis)
        throw new Error("Redis is not configured");
    // Release any previously held QR for this volunteer (LMOVE isn't needed
    // because we just move the old token back to available)
    await releaseVolunteer(sessionId, volunteerId);
    const token = await redis_js_1.redis.lpop(exports.KEYS.available(sessionId));
    if (!token)
        return null;
    const payload = { token, volunteerId, allocatedAt: Date.now() };
    await redis_js_1.redis.hset(exports.KEYS.allocated(sessionId), { [token]: JSON.stringify(payload) });
    return payload;
}
/**
 * Return a volunteer's current QR (if any) back to the available pool.
 * Called when the volunteer clicks "Next QR" before the old one was submitted.
 */
async function releaseVolunteer(sessionId, volunteerId) {
    if (!redis_js_1.redis)
        return;
    // Scan the allocated hash for this volunteer's token
    const all = await redis_js_1.redis.hgetall(exports.KEYS.allocated(sessionId));
    if (!all)
        return;
    for (const [token, raw] of Object.entries(all)) {
        try {
            const entry = typeof raw === "string" ? JSON.parse(raw) : raw;
            if (entry.volunteerId === volunteerId) {
                // Check it hasn't already been used
                const isUsed = await redis_js_1.redis.sismember(exports.KEYS.used(sessionId), token);
                if (!isUsed) {
                    await redis_js_1.redis.rpush(exports.KEYS.available(sessionId), token);
                }
                await redis_js_1.redis.hdel(exports.KEYS.allocated(sessionId), token);
                break;
            }
        }
        catch {
            // corrupted entry — remove it
            await redis_js_1.redis.hdel(exports.KEYS.allocated(sessionId), token);
        }
    }
}
/** Validate a token before submitting attendance. Returns the volunteer who held it. */
async function validateToken(sessionId, token) {
    if (!redis_js_1.redis)
        throw new Error("Redis is not configured");
    // Already used?
    const isUsed = await redis_js_1.redis.sismember(exports.KEYS.used(sessionId), token);
    if (isUsed)
        return { valid: false, reason: "Token already used" };
    // Currently allocated?
    const raw = await redis_js_1.redis.hget(exports.KEYS.allocated(sessionId), token);
    if (!raw) {
        // Was it in the available list? This can happen if the volunteer moved on
        // before the student submitted — the token went back to available.
        // We allow submission because scanning != consuming.
        return { valid: true }; // volunteerId unknown (token was released back)
    }
    try {
        const entry = typeof raw === "string" ? JSON.parse(raw) : raw;
        return { valid: true, volunteerId: entry.volunteerId };
    }
    catch {
        return { valid: false, reason: "Corrupted token entry" };
    }
}
/**
 * Mark a token as permanently used.
 * Removes it from allocated (if still there) and adds to the used set.
 */
async function markUsed(sessionId, token) {
    if (!redis_js_1.redis)
        return;
    await Promise.all([
        redis_js_1.redis.sadd(exports.KEYS.used(sessionId), token),
        redis_js_1.redis.hdel(exports.KEYS.allocated(sessionId), token),
    ]);
}
/** Returns current pool counts. */
async function poolStats(sessionId) {
    if (!redis_js_1.redis)
        return { available: 0, allocated: 0, used: 0 };
    const [available, allocated, used] = await Promise.all([
        redis_js_1.redis.llen(exports.KEYS.available(sessionId)),
        redis_js_1.redis.hlen(exports.KEYS.allocated(sessionId)),
        redis_js_1.redis.scard(exports.KEYS.used(sessionId)),
    ]);
    return { available, allocated, used };
}
/** Get a volunteer's currently allocated QR (if any). */
async function volunteerCurrentQR(sessionId, volunteerId) {
    if (!redis_js_1.redis)
        return null;
    const all = await redis_js_1.redis.hgetall(exports.KEYS.allocated(sessionId));
    if (!all)
        return null;
    for (const [token, raw] of Object.entries(all)) {
        try {
            const entry = typeof raw === "string" ? JSON.parse(raw) : raw;
            if (entry.volunteerId === volunteerId)
                return { ...entry, token };
        }
        catch { /* skip */ }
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
async function closePool(sessionId) {
    if (!redis_js_1.redis)
        return;
    await redis_js_1.redis.del(exports.KEYS.available(sessionId), exports.KEYS.allocated(sessionId), exports.KEYS.used(sessionId), exports.KEYS.meta(sessionId));
}
/** List all allocated tokens and their volunteer info (for the admin dashboard). */
async function listAllocated(sessionId) {
    if (!redis_js_1.redis)
        return [];
    const all = await redis_js_1.redis.hgetall(exports.KEYS.allocated(sessionId));
    if (!all)
        return [];
    return Object.entries(all).flatMap(([token, raw]) => {
        try {
            const entry = typeof raw === "string" ? JSON.parse(raw) : raw;
            return [{ ...entry, token }];
        }
        catch {
            return [];
        }
    });
}
