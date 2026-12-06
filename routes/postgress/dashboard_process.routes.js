import express from "express";
import {
  getProcessOverviewC,
  getProcessPreformC,
  getProcessSpoolC,
  getProcessBobbinC,
  getProcessGradeC,
  getProcessOptionsC,
  getProcessTowerC,
  getProcessPtMachineC,
  getProcessDaywiseC,
  getProcessRewindC,
  getProcessColoringC,
  getProcessLengthMapC,
  getProcessPreformBarC,
  exportProcessReportC,
} from "../../controller/postgres/dashboard/process/process_report.controller.js";

import { requirePermission } from "../../middleware/permission.middleware.js";

const router = express.Router();

// Same code the dashboard tab uses. Admins always pass; until the permission tables are
// migrated the middleware lets every request through (like the other requirePermission routes).
router.use("/dashboard/process", requirePermission("process.view"));

router.get("/dashboard/process/options", getProcessOptionsC);
router.get("/dashboard/process/overview", getProcessOverviewC);
router.get("/dashboard/process/grades", getProcessGradeC);
router.get("/dashboard/process/preforms", getProcessPreformC);
router.get("/dashboard/process/spools", getProcessSpoolC);
router.get("/dashboard/process/bobbins", getProcessBobbinC);
router.get("/dashboard/process/towers", getProcessTowerC);
router.get("/dashboard/process/ptmachines", getProcessPtMachineC);
router.get("/dashboard/process/daywise", getProcessDaywiseC);
router.get("/dashboard/process/rewind", getProcessRewindC);
router.get("/dashboard/process/coloring", getProcessColoringC);
router.get("/dashboard/process/lengthmap", getProcessLengthMapC);
router.get("/dashboard/process/preformbars", getProcessPreformBarC);
router.get("/dashboard/process/export", exportProcessReportC);

export default router;
