import express from "express";
import { getDrawTowersDashboardC } from "../../controller/postgres/dashboard/dashboard_draw.controller.js";
import { getDrawSummaryC } from "../../controller/postgres/dashboard/dashboard_draw_summary.controller.js";
const router = express.Router();
router.get("/dashboard/draw-towers", getDrawTowersDashboardC);
router.get("/dashboard/draw-summary", getDrawSummaryC);
export default router;
