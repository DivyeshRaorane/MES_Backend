import express from "express";
import { getFgStockC } from "../../controller/postgres/dashboard/fg/fg_stock.controller.js";
const router = express.Router();
router.get("/dashboard/fg-stock", getFgStockC);
export default router;
