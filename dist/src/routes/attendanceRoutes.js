"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_js_1 = require("../middleware/auth.js");
const rateLimitMiddleware_js_1 = require("../middleware/rateLimitMiddleware.js");
const express_2 = require("@clerk/express");
const attendanceController_js_1 = require("../controllers/attendanceController.js");
const router = (0, express_1.Router)();
// ── Admin — session management ──────────────────────────────────────────────
router.get("/sessions", auth_js_1.requireAdmin, attendanceController_js_1.listSessions);
router.post("/sessions", auth_js_1.requireAdmin, rateLimitMiddleware_js_1.writeRateLimit, attendanceController_js_1.createSession);
router.get("/sessions/:id", auth_js_1.requireAdmin, attendanceController_js_1.getSession);
router.post("/sessions/:id/mint", auth_js_1.requireAdmin, rateLimitMiddleware_js_1.writeRateLimit, attendanceController_js_1.mintMore);
router.post("/sessions/:id/close", auth_js_1.requireAdmin, rateLimitMiddleware_js_1.writeRateLimit, attendanceController_js_1.closeSession);
router.delete("/sessions/:id", auth_js_1.requireAdmin, attendanceController_js_1.deleteSession);
router.get("/sessions/:id/records", auth_js_1.requireAdmin, attendanceController_js_1.getRecords);
router.get("/sessions/:id/volunteers", auth_js_1.requireAdmin, attendanceController_js_1.getVolunteerActivity);
router.get("/sessions/:id/pool", auth_js_1.requireAdmin, attendanceController_js_1.getPoolStats);
router.get("/sessions/:id/report", auth_js_1.requireAdmin, attendanceController_js_1.downloadReport);
// ── Admin — volunteer list management ──────────────────────────────────────
router.get("/sessions/:id/volunteers/list", auth_js_1.requireAdmin, attendanceController_js_1.listSessionVolunteers);
router.post("/sessions/:id/volunteers/add", auth_js_1.requireAdmin, rateLimitMiddleware_js_1.writeRateLimit, attendanceController_js_1.addVolunteer);
router.delete("/sessions/:id/volunteers/:userId", auth_js_1.requireAdmin, attendanceController_js_1.removeVolunteer);
// ── Volunteer (any signed-in user) ─────────────────────────────────────────
router.get("/sessions/:id/volunteer/current", (0, express_2.clerkMiddleware)(), attendanceController_js_1.getMyQR);
router.post("/sessions/:id/volunteer/next", (0, express_2.clerkMiddleware)(), rateLimitMiddleware_js_1.writeRateLimit, attendanceController_js_1.getNextQR);
// ── Student — public (no auth required) ────────────────────────────────────
router.get("/submit/:sessionId/:token", attendanceController_js_1.verifyToken);
router.post("/submit/:sessionId/:token", rateLimitMiddleware_js_1.writeRateLimit, attendanceController_js_1.submitAttendance);
exports.default = router;
