import express from "express";
import { getPtStockC } from "../../controller/postgres/dashboard/pt/pt_stock.controller.js";
import { getPtSummaryC } from "../../controller/postgres/dashboard/pt/pt_summary.controller.js";
import { getPt2hrsDashboardC } from "../../controller/postgres/dashboard/pt/pt_2hrs.controller.js";
const router = express.Router();
router.get("/dashboard/pt-stock", getPtStockC);
router.get("/dashboard/pt-summary", getPtSummaryC);
router.get("/dashboard/pt-2hrs", getPt2hrsDashboardC);
export default router;
