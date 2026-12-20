import { Router } from "express";
import { requireAdmin } from "../middleware/auth.js";
import { writeRateLimit } from "../middleware/rateLimitMiddleware.js";
import { clerkMiddleware } from "@clerk/express";
import {
  // admin — session CRUD
  createSession, listSessions, getSession,
  mintMore, closeSession, deleteSession,
  getRecords, getVolunteerActivity, getPoolStats,
  downloadReport,
  // admin — volunteer list management
  listSessionVolunteers, addVolunteer, removeVolunteer,
  // volunteer
  getMyQR, getNextQR,
  // student (public)
  verifyToken, submitAttendance,
} from "../controllers/attendanceController.js";

const router = Router();

// ── Admin — session management ──────────────────────────────────────────────
router.get("/sessions",                requireAdmin, listSessions);
router.post("/sessions",               requireAdmin, writeRateLimit, createSession);
router.get("/sessions/:id",            requireAdmin, getSession);
router.post("/sessions/:id/mint",      requireAdmin, writeRateLimit, mintMore);
router.post("/sessions/:id/close",     requireAdmin, writeRateLimit, closeSession);
router.delete("/sessions/:id",         requireAdmin, deleteSession);
router.get("/sessions/:id/records",    requireAdmin, getRecords);
router.get("/sessions/:id/volunteers", requireAdmin, getVolunteerActivity);
router.get("/sessions/:id/pool",       requireAdmin, getPoolStats);
router.get("/sessions/:id/report",     requireAdmin, downloadReport);

// ── Admin — volunteer list management ──────────────────────────────────────
router.get("/sessions/:id/volunteers/list",         requireAdmin, listSessionVolunteers);
router.post("/sessions/:id/volunteers/add",         requireAdmin, writeRateLimit, addVolunteer);
router.delete("/sessions/:id/volunteers/:userId",   requireAdmin, removeVolunteer);

// ── Volunteer (any signed-in user) ─────────────────────────────────────────
router.get("/sessions/:id/volunteer/current", clerkMiddleware(), getMyQR);
router.post("/sessions/:id/volunteer/next",   clerkMiddleware(), writeRateLimit, getNextQR);

// ── Student — public (no auth required) ────────────────────────────────────
router.get("/submit/:sessionId/:token",  verifyToken);
router.post("/submit/:sessionId/:token", writeRateLimit, submitAttendance);

export default router;
