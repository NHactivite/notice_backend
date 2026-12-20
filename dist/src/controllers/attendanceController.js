"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteSession = exports.downloadReport = exports.removeVolunteer = exports.addVolunteer = exports.listSessionVolunteers = exports.submitAttendance = exports.verifyToken = exports.getNextQR = exports.getMyQR = exports.getPoolStats = exports.getVolunteerActivity = exports.getRecords = exports.closeSession = exports.mintMore = exports.getSession = exports.listSessions = exports.createSession = void 0;
const express_1 = require("@clerk/express");
const mongoose_1 = require("mongoose");
const helpers_js_1 = require("../utils/helpers.js");
const qrPool_js_1 = require("../utils/qrPool.js");
const AttendanceSession_js_1 = __importDefault(require("../models/AttendanceSession.js"));
const AttendanceRecord_js_1 = __importDefault(require("../models/AttendanceRecord.js"));
const cache_js_1 = require("../utils/cache.js");
const generateAttendancePdf_js_1 = require("../utils/generateAttendancePdf.js");
// Clerk backend client for user lookups
const clerk = (0, express_1.createClerkClient)({ secretKey: process.env.CLERK_SECRET_KEY });
/** Express 5 types req.params values as string | string[]; this helper narrows to string. */
const p = (v) => (Array.isArray(v) ? v[0] : v);
// ─────────────────────────────────────────────────────────────────────────────
// ADMIN — session management
// ─────────────────────────────────────────────────────────────────────────────
/** POST /api/attendance/sessions  (admin) */
exports.createSession = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const { title, description, eventId, initialCount = 50 } = req.body;
    if (!title)
        throw new helpers_js_1.ApiError(400, "title is required");
    const count = Math.min(5000, Math.max(1, Number(initialCount) || 50));
    if (eventId && !(0, mongoose_1.isValidObjectId)(eventId))
        throw new helpers_js_1.ApiError(400, "Invalid eventId");
    const session = await AttendanceSession_js_1.default.create({
        title: title.trim(),
        description: description?.trim(),
        eventId: eventId || undefined,
        totalGenerated: count,
        createdBy: req.user.id,
    });
    await (0, qrPool_js_1.mintTokens)(String(session._id), count);
    (0, cache_js_1.noStore)(res);
    res.status(201).json({ success: true, data: session });
});
/** GET /api/attendance/sessions  (admin) */
exports.listSessions = (0, helpers_js_1.asyncHandler)(async (_req, res) => {
    const sessions = await AttendanceSession_js_1.default.find().sort({ createdAt: -1 });
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, data: sessions });
});
/** GET /api/attendance/sessions/:id  (admin) */
exports.getSession = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id));
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    const stats = await (0, qrPool_js_1.poolStats)(String(session._id));
    const submittedCount = await AttendanceRecord_js_1.default.countDocuments({ sessionId: session._id });
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, data: { ...session.toJSON(), pool: stats, submittedCount } });
});
/** POST /api/attendance/sessions/:id/mint  (admin) — add more QR tokens */
exports.mintMore = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id));
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    if (session.status === "closed")
        throw new helpers_js_1.ApiError(409, "Session is already closed");
    const count = Math.min(5000, Math.max(1, Number(req.body.count) || 50));
    await (0, qrPool_js_1.mintTokens)(String(session._id), count);
    session.totalGenerated += count;
    await session.save();
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, minted: count, totalGenerated: session.totalGenerated });
});
/** POST /api/attendance/sessions/:id/close  (admin) */
exports.closeSession = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id));
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    if (session.status === "closed")
        throw new helpers_js_1.ApiError(409, "Already closed");
    await (0, qrPool_js_1.closePool)(String(session._id));
    session.status = "closed";
    session.closedAt = new Date();
    await session.save();
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, data: session });
});
/** GET /api/attendance/sessions/:id/records  (admin) — live attendance list */
exports.getRecords = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const sessionId = p(req.params.id);
    const { page = "1", limit = "50", department, semester } = req.query;
    const pageN = Math.max(1, Number(page));
    const limitN = Math.min(200, Math.max(1, Number(limit)));
    const filter = { sessionId };
    if (department)
        filter.department = { $regex: department, $options: "i" };
    if (semester)
        filter.semester = Number(semester);
    const [records, total] = await Promise.all([
        AttendanceRecord_js_1.default.find(filter)
            .sort({ submittedAt: -1 })
            .skip((pageN - 1) * limitN)
            .limit(limitN),
        AttendanceRecord_js_1.default.countDocuments(filter),
    ]);
    (0, cache_js_1.noStore)(res);
    res.json({
        success: true,
        data: records,
        pagination: { page: pageN, limit: limitN, total, pages: Math.ceil(total / limitN) },
    });
});
/** GET /api/attendance/sessions/:id/volunteers  (admin) — who holds what QR right now */
exports.getVolunteerActivity = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const sessionId = p(req.params.id);
    const [allocated, pool] = await Promise.all([
        (0, qrPool_js_1.listAllocated)(sessionId),
        (0, qrPool_js_1.poolStats)(sessionId),
    ]);
    // Per-volunteer submission counts
    const perVolunteer = await AttendanceRecord_js_1.default.aggregate([
        { $match: { sessionId } },
        { $group: { _id: "$volunteerId", count: { $sum: 1 } } },
    ]);
    const submitMap = Object.fromEntries(perVolunteer.map((v) => [v._id, v.count]));
    (0, cache_js_1.noStore)(res);
    res.json({
        success: true,
        data: allocated.map((a) => ({
            volunteerId: a.volunteerId,
            currentToken: a.token,
            allocatedAt: a.allocatedAt,
            submissions: submitMap[a.volunteerId] ?? 0,
        })),
        pool,
    });
});
/** GET /api/attendance/sessions/:id/pool  (admin) — raw pool counts */
exports.getPoolStats = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, data: await (0, qrPool_js_1.poolStats)(p(req.params.id)) });
});
// ─────────────────────────────────────────────────────────────────────────────
// VOLUNTEER — QR allocation
// ─────────────────────────────────────────────────────────────────────────────
/** GET /api/attendance/sessions/:id/volunteer/current  (auth) */
exports.getMyQR = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const { userId } = (0, express_1.getAuth)(req);
    if (!userId)
        throw new helpers_js_1.ApiError(401, "Not authenticated");
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id)).select("status title volunteers");
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    if (session.status === "closed")
        throw new helpers_js_1.ApiError(410, "Session is closed");
    // Check volunteer access list (empty list = open access; populated list = restricted)
    if (session.volunteers.length > 0) {
        const isAllowed = session.volunteers.some((v) => v.userId === userId);
        if (!isAllowed)
            throw new helpers_js_1.ApiError(403, "You are not registered as a volunteer for this session");
    }
    const current = await (0, qrPool_js_1.volunteerCurrentQR)(String(session._id), userId);
    const stats = await (0, qrPool_js_1.poolStats)(String(session._id));
    (0, cache_js_1.noStore)(res);
    res.json({
        success: true,
        current,
        poolAvailable: stats.available,
        session: { _id: session._id, title: session.title, status: session.status },
    });
});
/** POST /api/attendance/sessions/:id/volunteer/next  (auth) — atomically get next QR */
exports.getNextQR = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const { userId } = (0, express_1.getAuth)(req);
    if (!userId)
        throw new helpers_js_1.ApiError(401, "Not authenticated");
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id)).select("status title volunteers");
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    if (session.status === "closed")
        throw new helpers_js_1.ApiError(410, "Session is closed");
    // Check volunteer access list
    if (session.volunteers.length > 0) {
        const isAllowed = session.volunteers.some((v) => v.userId === userId);
        if (!isAllowed)
            throw new helpers_js_1.ApiError(403, "You are not registered as a volunteer for this session");
    }
    const allocated = await (0, qrPool_js_1.allocateNext)(String(session._id), userId);
    if (!allocated)
        throw new helpers_js_1.ApiError(503, "No QR codes available in the pool");
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, data: allocated });
});
// ─────────────────────────────────────────────────────────────────────────────
// STUDENT — attendance submission (public, no auth)
// ─────────────────────────────────────────────────────────────────────────────
/** GET /api/attendance/submit/:sessionId/:token  — verify token before showing the form */
exports.verifyToken = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const sessionId = p(req.params.sessionId);
    const token = p(req.params.token);
    const session = await AttendanceSession_js_1.default.findById(sessionId).select("status title");
    if (!session)
        throw new helpers_js_1.ApiError(404, "Invalid session");
    if (session.status === "closed")
        throw new helpers_js_1.ApiError(410, "This event has ended");
    const result = await (0, qrPool_js_1.validateToken)(sessionId, token);
    if (!result.valid)
        throw new helpers_js_1.ApiError(409, result.reason ?? "Token is not valid");
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, session: { id: session._id, title: session.title } });
});
/** POST /api/attendance/submit/:sessionId/:token  — student submits attendance */
exports.submitAttendance = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const sessionId = p(req.params.sessionId);
    const token = p(req.params.token);
    const { name, studentClass, department, semester, rollNumber } = req.body;
    // Basic validation
    if (!name?.trim())
        throw new helpers_js_1.ApiError(400, "name is required");
    if (!studentClass?.trim())
        throw new helpers_js_1.ApiError(400, "class is required");
    if (!department?.trim())
        throw new helpers_js_1.ApiError(400, "department is required");
    const sem = Number(semester);
    if (!sem || sem < 1 || sem > 12)
        throw new helpers_js_1.ApiError(400, "semester must be 1–12");
    if (!rollNumber?.trim())
        throw new helpers_js_1.ApiError(400, "rollNumber is required");
    const session = await AttendanceSession_js_1.default.findById(sessionId).select("status");
    if (!session)
        throw new helpers_js_1.ApiError(404, "Invalid session");
    if (session.status === "closed")
        throw new helpers_js_1.ApiError(410, "This event has ended");
    // Validate token (must not already be used)
    const { valid, volunteerId, reason } = await (0, qrPool_js_1.validateToken)(sessionId, token);
    if (!valid)
        throw new helpers_js_1.ApiError(409, reason ?? "Token is not valid");
    // Write the permanent record (unique indexes prevent duplicates at the DB level)
    try {
        await AttendanceRecord_js_1.default.create({
            sessionId,
            token,
            name: name.trim(),
            studentClass: studentClass.trim(),
            department: department.trim(),
            semester: sem,
            rollNumber: rollNumber.trim().toUpperCase(),
            volunteerId: volunteerId ?? "unknown",
            submittedAt: new Date(),
            ipAddress: req.ip,
        });
    }
    catch (err) {
        if (err.code === 11000) {
            const keys = Object.keys(err.keyPattern ?? {});
            if (keys.includes("token"))
                throw new helpers_js_1.ApiError(409, "This QR code has already been used");
            if (keys.includes("rollNumber"))
                throw new helpers_js_1.ApiError(409, "You have already submitted attendance for this event");
            throw new helpers_js_1.ApiError(409, "Duplicate submission");
        }
        throw err;
    }
    // Mark token as permanently used in Redis
    await (0, qrPool_js_1.markUsed)(sessionId, token);
    (0, cache_js_1.noStore)(res);
    res.status(201).json({ success: true, message: "Attendance recorded successfully" });
});
// ─────────────────────────────────────────────────────────────────────────────
// ADMIN — volunteer list management
// ─────────────────────────────────────────────────────────────────────────────
/** GET /api/attendance/sessions/:id/volunteers/list  (admin) */
exports.listSessionVolunteers = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id)).select("volunteers status title");
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, data: session.volunteers });
});
/**
 * POST /api/attendance/sessions/:id/volunteers/add  (admin)
 * Body: { identifier: string }  — email address OR Clerk userId (starts with "user_")
 */
exports.addVolunteer = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id));
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    const { identifier } = req.body;
    if (!identifier?.trim())
        throw new helpers_js_1.ApiError(400, "identifier (email or userId) is required");
    const id = identifier.trim();
    let userId;
    let email;
    let name;
    // ── Look up the Clerk user ──────────────────────────────────────────────
    try {
        if (id.startsWith("user_")) {
            // Direct userId lookup
            const user = await clerk.users.getUser(id);
            userId = user.id;
            email = user.emailAddresses[0]?.emailAddress ?? "";
            name = [user.firstName, user.lastName].filter(Boolean).join(" ") || undefined;
        }
        else {
            // Email lookup
            const list = await clerk.users.getUserList({ emailAddress: [id] });
            if (!list.data.length)
                throw new helpers_js_1.ApiError(404, `No Clerk user found with email "${id}"`);
            const user = list.data[0];
            userId = user.id;
            email = user.emailAddresses[0]?.emailAddress ?? id;
            name = [user.firstName, user.lastName].filter(Boolean).join(" ") || undefined;
        }
    }
    catch (err) {
        if (err instanceof helpers_js_1.ApiError)
            throw err;
        throw new helpers_js_1.ApiError(404, `Could not find Clerk user: ${err.message}`);
    }
    // ── Check for duplicates ────────────────────────────────────────────────
    const already = session.volunteers.some((v) => v.userId === userId);
    if (already)
        throw new helpers_js_1.ApiError(409, "This user is already a volunteer for this session");
    // ── Append and save ─────────────────────────────────────────────────────
    session.volunteers.push({ userId, email, name, addedAt: new Date() });
    await session.save();
    (0, cache_js_1.noStore)(res);
    res.status(201).json({
        success: true,
        data: { userId, email, name, addedAt: session.volunteers.at(-1).addedAt },
    });
});
/**
 * DELETE /api/attendance/sessions/:id/volunteers/:userId  (admin)
 */
exports.removeVolunteer = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id));
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    const targetId = p(req.params.userId);
    const before = session.volunteers.length;
    session.volunteers = session.volunteers.filter((v) => v.userId !== targetId);
    if (session.volunteers.length === before)
        throw new helpers_js_1.ApiError(404, "Volunteer not found in this session");
    await session.save();
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, message: "Volunteer removed" });
});
// ─────────────────────────────────────────────────────────────────────────────
// ADMIN — PDF report download
// ─────────────────────────────────────────────────────────────────────────────
/** GET /api/attendance/sessions/:id/report  (admin) — streams attendance PDF */
exports.downloadReport = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id));
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    const records = await AttendanceRecord_js_1.default.find({ sessionId: session._id })
        .sort({ department: 1, rollNumber: 1 })
        .lean();
    (0, generateAttendancePdf_js_1.generateAttendancePdf)(res, {
        title: session.title,
        description: session.description,
        createdAt: session.createdAt,
        status: session.status,
        totalGenerated: session.totalGenerated,
    }, records.map((r) => ({
        name: r.name,
        studentClass: r.studentClass,
        rollNumber: r.rollNumber,
        department: r.department,
        semester: r.semester,
        submittedAt: r.submittedAt,
    })));
});
// ─────────────────────────────────────────────────────────────────────────────
// ADMIN — delete session
// ─────────────────────────────────────────────────────────────────────────────
/**
 * DELETE /api/attendance/sessions/:id  (admin)
 * Removes the session, all attendance records, and cleans up Redis.
 */
exports.deleteSession = (0, helpers_js_1.asyncHandler)(async (req, res) => {
    const session = await AttendanceSession_js_1.default.findById(p(req.params.id));
    if (!session)
        throw new helpers_js_1.ApiError(404, "Session not found");
    // 1. Clean up Redis keys (safe even if already closed/empty)
    await (0, qrPool_js_1.closePool)(String(session._id));
    // 2. Delete all attendance records for this session
    await AttendanceRecord_js_1.default.deleteMany({ sessionId: session._id });
    // 3. Delete the session document itself
    await AttendanceSession_js_1.default.findByIdAndDelete(session._id);
    (0, cache_js_1.noStore)(res);
    res.json({ success: true, message: "Session deleted" });
});
