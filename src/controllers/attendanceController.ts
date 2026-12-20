import { getAuth, createClerkClient } from "@clerk/express";
import { isValidObjectId } from "mongoose";
import { asyncHandler, ApiError } from "../utils/helpers.js";
import {
  mintTokens, allocateNext, poolStats, validateToken,
  markUsed, volunteerCurrentQR, closePool, listAllocated,
} from "../utils/qrPool.js";
import AttendanceSession from "../models/AttendanceSession.js";
import AttendanceRecord from "../models/AttendanceRecord.js";
import { noStore } from "../utils/cache.js";
import { generateAttendancePdf } from "../utils/generateAttendancePdf.js";

// Clerk backend client for user lookups
const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });

/** Express 5 types req.params values as string | string[]; this helper narrows to string. */
const p = (v: string | string[]): string => (Array.isArray(v) ? v[0] : v);

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN — session management
// ─────────────────────────────────────────────────────────────────────────────

/** POST /api/attendance/sessions  (admin) */
export const createSession = asyncHandler(async (req, res) => {
  const { title, description, eventId, initialCount = 50 } = req.body as {
    title: string; description?: string; eventId?: string; initialCount?: number;
  };
  if (!title) throw new ApiError(400, "title is required");
  const count = Math.min(5000, Math.max(1, Number(initialCount) || 50));

  if (eventId && !isValidObjectId(eventId)) throw new ApiError(400, "Invalid eventId");

  const session = await AttendanceSession.create({
    title: title.trim(),
    description: description?.trim(),
    eventId: eventId || undefined,
    totalGenerated: count,
    createdBy: req.user!.id,
  });

  await mintTokens(String(session._id), count);
  noStore(res);
  res.status(201).json({ success: true, data: session });
});

/** GET /api/attendance/sessions  (admin) */
export const listSessions = asyncHandler(async (_req, res) => {
  const sessions = await AttendanceSession.find().sort({ createdAt: -1 });
  noStore(res);
  res.json({ success: true, data: sessions });
});

/** GET /api/attendance/sessions/:id  (admin) */
export const getSession = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(p(req.params.id));
  if (!session) throw new ApiError(404, "Session not found");

  const stats = await poolStats(String(session._id));
  const submittedCount = await AttendanceRecord.countDocuments({ sessionId: session._id });

  noStore(res);
  res.json({ success: true, data: { ...session.toJSON(), pool: stats, submittedCount } });
});

/** POST /api/attendance/sessions/:id/mint  (admin) — add more QR tokens */
export const mintMore = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(p(req.params.id));
  if (!session) throw new ApiError(404, "Session not found");
  if (session.status === "closed") throw new ApiError(409, "Session is already closed");

  const count = Math.min(5000, Math.max(1, Number(req.body.count) || 50));
  await mintTokens(String(session._id), count);
  session.totalGenerated += count;
  await session.save();

  noStore(res);
  res.json({ success: true, minted: count, totalGenerated: session.totalGenerated });
});

/** POST /api/attendance/sessions/:id/close  (admin) */
export const closeSession = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(p(req.params.id));
  if (!session) throw new ApiError(404, "Session not found");
  if (session.status === "closed") throw new ApiError(409, "Already closed");

  await closePool(String(session._id));
  session.status = "closed";
  session.closedAt = new Date();
  await session.save();

  noStore(res);
  res.json({ success: true, data: session });
});

/** GET /api/attendance/sessions/:id/records  (admin) — live attendance list */
export const getRecords = asyncHandler(async (req, res) => {
  const sessionId = p(req.params.id);
  const { page = "1", limit = "50", department, semester } = req.query as Record<string, string | undefined>;
  const pageN  = Math.max(1, Number(page));
  const limitN = Math.min(200, Math.max(1, Number(limit)));

  const filter: Record<string, unknown> = { sessionId };
  if (department) filter.department = { $regex: department, $options: "i" };
  if (semester)   filter.semester = Number(semester);

  const [records, total] = await Promise.all([
    AttendanceRecord.find(filter)
      .sort({ submittedAt: -1 })
      .skip((pageN - 1) * limitN)
      .limit(limitN),
    AttendanceRecord.countDocuments(filter),
  ]);

  noStore(res);
  res.json({
    success: true,
    data: records,
    pagination: { page: pageN, limit: limitN, total, pages: Math.ceil(total / limitN) },
  });
});

/** GET /api/attendance/sessions/:id/volunteers  (admin) — who holds what QR right now */
export const getVolunteerActivity = asyncHandler(async (req, res) => {
  const sessionId = p(req.params.id);
  const [allocated, pool] = await Promise.all([
    listAllocated(sessionId),
    poolStats(sessionId),
  ]);

  // Per-volunteer submission counts
  const perVolunteer = await AttendanceRecord.aggregate([
    { $match: { sessionId } },
    { $group: { _id: "$volunteerId", count: { $sum: 1 } } },
  ]);
  const submitMap = Object.fromEntries(perVolunteer.map((v) => [v._id as string, v.count as number]));

  noStore(res);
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
export const getPoolStats = asyncHandler(async (req, res) => {
  noStore(res);
  res.json({ success: true, data: await poolStats(p(req.params.id)) });
});

// ─────────────────────────────────────────────────────────────────────────────
// VOLUNTEER — QR allocation
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/attendance/sessions/:id/volunteer/current  (auth) */
export const getMyQR = asyncHandler(async (req, res) => {
  const { userId } = getAuth(req);
  if (!userId) throw new ApiError(401, "Not authenticated");

  const session = await AttendanceSession.findById(p(req.params.id)).select("status title volunteers");
  if (!session) throw new ApiError(404, "Session not found");
  if (session.status === "closed") throw new ApiError(410, "Session is closed");

  // Check volunteer access list (empty list = open access; populated list = restricted)
  if (session.volunteers.length > 0) {
    const isAllowed = session.volunteers.some((v) => v.userId === userId);
    if (!isAllowed) throw new ApiError(403, "You are not registered as a volunteer for this session");
  }

  const current = await volunteerCurrentQR(String(session._id), userId);
  const stats   = await poolStats(String(session._id));

  noStore(res);
  res.json({
    success: true,
    current,
    poolAvailable: stats.available,
    session: { _id: session._id, title: session.title, status: session.status },
  });
});

/** POST /api/attendance/sessions/:id/volunteer/next  (auth) — atomically get next QR */
export const getNextQR = asyncHandler(async (req, res) => {
  const { userId } = getAuth(req);
  if (!userId) throw new ApiError(401, "Not authenticated");

  const session = await AttendanceSession.findById(p(req.params.id)).select("status title volunteers");
  if (!session) throw new ApiError(404, "Session not found");
  if (session.status === "closed") throw new ApiError(410, "Session is closed");

  // Check volunteer access list
  if (session.volunteers.length > 0) {
    const isAllowed = session.volunteers.some((v) => v.userId === userId);
    if (!isAllowed) throw new ApiError(403, "You are not registered as a volunteer for this session");
  }

  const allocated = await allocateNext(String(session._id), userId);
  if (!allocated) throw new ApiError(503, "No QR codes available in the pool");

  noStore(res);
  res.json({ success: true, data: allocated });
});

// ─────────────────────────────────────────────────────────────────────────────
// STUDENT — attendance submission (public, no auth)
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/attendance/submit/:sessionId/:token  — verify token before showing the form */
export const verifyToken = asyncHandler(async (req, res) => {
  const sessionId = p(req.params.sessionId);
  const token     = p(req.params.token);

  const session = await AttendanceSession.findById(sessionId).select("status title");
  if (!session) throw new ApiError(404, "Invalid session");
  if (session.status === "closed") throw new ApiError(410, "This event has ended");

  const result = await validateToken(sessionId, token);
  if (!result.valid) throw new ApiError(409, result.reason ?? "Token is not valid");

  noStore(res);
  res.json({ success: true, session: { id: session._id, title: session.title } });
});

/** POST /api/attendance/submit/:sessionId/:token  — student submits attendance */
export const submitAttendance = asyncHandler(async (req, res) => {
  const sessionId = p(req.params.sessionId);
  const token     = p(req.params.token);
  const { name, studentClass, department, semester, rollNumber } = req.body as {
    name: string; studentClass: string;
    department: string; semester: number | string; rollNumber: string;
  };

  // Basic validation
  if (!name?.trim()) throw new ApiError(400, "name is required");
  if (!studentClass?.trim()) throw new ApiError(400, "class is required");
  if (!department?.trim()) throw new ApiError(400, "department is required");
  const sem = Number(semester);
  if (!sem || sem < 1 || sem > 12) throw new ApiError(400, "semester must be 1–12");
  if (!rollNumber?.trim()) throw new ApiError(400, "rollNumber is required");

  const session = await AttendanceSession.findById(sessionId).select("status");
  if (!session) throw new ApiError(404, "Invalid session");
  if (session.status === "closed") throw new ApiError(410, "This event has ended");

  // Validate token (must not already be used)
  const { valid, volunteerId, reason } = await validateToken(sessionId, token);
  if (!valid) throw new ApiError(409, reason ?? "Token is not valid");

  // Write the permanent record (unique indexes prevent duplicates at the DB level)
  try {
    await AttendanceRecord.create({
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
  } catch (err: any) {
    if (err.code === 11000) {
      const keys = Object.keys(err.keyPattern ?? {});
      if (keys.includes("token"))      throw new ApiError(409, "This QR code has already been used");
      if (keys.includes("rollNumber")) throw new ApiError(409, "You have already submitted attendance for this event");
      throw new ApiError(409, "Duplicate submission");
    }
    throw err;
  }

  // Mark token as permanently used in Redis
  await markUsed(sessionId, token);

  noStore(res);
  res.status(201).json({ success: true, message: "Attendance recorded successfully" });
});

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN — volunteer list management
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/attendance/sessions/:id/volunteers/list  (admin) */
export const listSessionVolunteers = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(p(req.params.id)).select("volunteers status title");
  if (!session) throw new ApiError(404, "Session not found");
  noStore(res);
  res.json({ success: true, data: session.volunteers });
});

/**
 * POST /api/attendance/sessions/:id/volunteers/add  (admin)
 * Body: { identifier: string }  — email address OR Clerk userId (starts with "user_")
 */
export const addVolunteer = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(p(req.params.id));
  if (!session) throw new ApiError(404, "Session not found");

  const { identifier } = req.body as { identifier?: string };
  if (!identifier?.trim()) throw new ApiError(400, "identifier (email or userId) is required");

  const id = identifier.trim();
  let userId: string;
  let email: string;
  let name: string | undefined;

  // ── Look up the Clerk user ──────────────────────────────────────────────
  try {
    if (id.startsWith("user_")) {
      // Direct userId lookup
      const user = await clerk.users.getUser(id);
      userId = user.id;
      email  = user.emailAddresses[0]?.emailAddress ?? "";
      name   = [user.firstName, user.lastName].filter(Boolean).join(" ") || undefined;
    } else {
      // Email lookup
      const list = await clerk.users.getUserList({ emailAddress: [id] });
      if (!list.data.length) throw new ApiError(404, `No Clerk user found with email "${id}"`);
      const user = list.data[0];
      userId = user.id;
      email  = user.emailAddresses[0]?.emailAddress ?? id;
      name   = [user.firstName, user.lastName].filter(Boolean).join(" ") || undefined;
    }
  } catch (err: unknown) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(404, `Could not find Clerk user: ${(err as Error).message}`);
  }

  // ── Check for duplicates ────────────────────────────────────────────────
  const already = session.volunteers.some((v) => v.userId === userId);
  if (already) throw new ApiError(409, "This user is already a volunteer for this session");

  // ── Append and save ─────────────────────────────────────────────────────
  session.volunteers.push({ userId, email, name, addedAt: new Date() });
  await session.save();

  noStore(res);
  res.status(201).json({
    success: true,
    data: { userId, email, name, addedAt: session.volunteers.at(-1)!.addedAt },
  });
});

/**
 * DELETE /api/attendance/sessions/:id/volunteers/:userId  (admin)
 */
export const removeVolunteer = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(p(req.params.id));
  if (!session) throw new ApiError(404, "Session not found");

  const targetId = p(req.params.userId);
  const before = session.volunteers.length;
  session.volunteers = session.volunteers.filter((v) => v.userId !== targetId) as typeof session.volunteers;

  if (session.volunteers.length === before) throw new ApiError(404, "Volunteer not found in this session");

  await session.save();
  noStore(res);
  res.json({ success: true, message: "Volunteer removed" });
});

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN — PDF report download
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/attendance/sessions/:id/report  (admin) — streams attendance PDF */
export const downloadReport = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(p(req.params.id));
  if (!session) throw new ApiError(404, "Session not found");

  const records = await AttendanceRecord.find({ sessionId: session._id })
    .sort({ department: 1, rollNumber: 1 })
    .lean();

  generateAttendancePdf(
    res,
    {
      title:          session.title,
      description:    session.description,
      createdAt:      (session as unknown as { createdAt: Date }).createdAt,
      status:         session.status,
      totalGenerated: session.totalGenerated,
    },
    records.map((r) => ({
      name:         r.name,
      studentClass: r.studentClass,
      rollNumber:   r.rollNumber,
      department:   r.department,
      semester:     r.semester,
      submittedAt:  r.submittedAt,
    }))
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN — delete session
// ─────────────────────────────────────────────────────────────────────────────

/**
 * DELETE /api/attendance/sessions/:id  (admin)
 * Removes the session, all attendance records, and cleans up Redis.
 */
export const deleteSession = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(p(req.params.id));
  if (!session) throw new ApiError(404, "Session not found");

  // 1. Clean up Redis keys (safe even if already closed/empty)
  await closePool(String(session._id));

  // 2. Delete all attendance records for this session
  await AttendanceRecord.deleteMany({ sessionId: session._id });

  // 3. Delete the session document itself
  await AttendanceSession.findByIdAndDelete(session._id);

  noStore(res);
  res.json({ success: true, message: "Session deleted" });
});
