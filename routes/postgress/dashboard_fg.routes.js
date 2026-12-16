import express from "express";
import { getFgStockC } from "../../controller/postgres/dashboard/fg/fg_stock.controller.js";
import { getFgStockByVendorC } from "../../controller/postgres/dashboard/fg/fg_stock_vendor.controller.js";
const router = express.Router();
router.get("/dashboard/fg-stock", getFgStockC);
router.get("/dashboard/fg-stock-vendor", getFgStockByVendorC);
export default router;
