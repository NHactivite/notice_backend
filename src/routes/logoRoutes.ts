import { Router } from "express";
import { requireAdmin } from "../middleware/auth";
import { writeRateLimit } from "../middleware/rateLimitMiddleware";
import { logoUpload } from "../middleware/upload";
import { listLogos, createLogo, deleteLogo } from "../controllers/logoController";

const router = Router();
router.get("/", requireAdmin, listLogos);
router.post("/", requireAdmin, writeRateLimit, logoUpload, createLogo);
router.delete("/:id", requireAdmin, writeRateLimit, deleteLogo);
export default router;