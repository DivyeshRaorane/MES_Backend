import express from "express";
import { getDrawTowersDashboardC } from "../../controller/postgres/dashboard/dashboard_draw.controller.js";
import { getDrawSummaryC } from "../../controller/postgres/dashboard/dashboard_draw_summary.controller.js";
import { getRewRejectionC } from "../../controller/postgres/dashboard/dashboard_rew_rejection.controller.js";
const router = express.Router();
router.get("/dashboard/draw-towers", getDrawTowersDashboardC);
router.get("/dashboard/draw-summary", getDrawSummaryC);
router.get("/dashboard/rew-rejection", getRewRejectionC);
export default router;
