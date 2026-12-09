import express from "express";
import { getProcessReportC } from "../../controller/postgres/dashboard/process/process_report.controller.js";
import {
  getProcessReportSpecC,
  upsertProcessReportSpecC,
  getProcessReportQcColumnsC,
} from "../../controller/postgres/dashboard/process/process_report_spec.controller.js";
import { requirePermission } from "../../middleware/permission.middleware.js";
import { requireRole } from "../../middleware/aut_middleware.js";

const router = express.Router();

// Admins always pass; until the permission tables are migrated the middleware lets requests through.
router.get("/dashboard/process-report", requirePermission("process.view"), getProcessReportC);

// Process Report Spec master (cell-colouring thresholds). Read: any logged-in user.
// Write: admin role (JWT is checked globally in app.js).
router.get("/dashboard/process-report/spec", getProcessReportSpecC);
router.post("/dashboard/process-report/spec", requireRole("admin"), upsertProcessReportSpecC);
router.get("/dashboard/process-report/qc-columns", getProcessReportQcColumnsC);

export default router;
