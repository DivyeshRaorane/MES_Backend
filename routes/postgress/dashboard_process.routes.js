import express from "express";
import { getProcessReportC } from "../../controller/postgres/dashboard/process/process_report.controller.js";
import { requirePermission } from "../../middleware/permission.middleware.js";

const router = express.Router();

// Admins always pass; until the permission tables are migrated the middleware lets requests through.
router.get("/dashboard/process-report", requirePermission("process.view"), getProcessReportC);

export default router;
