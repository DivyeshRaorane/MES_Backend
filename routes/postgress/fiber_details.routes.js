import express from "express";
import { getFiberDetailsC } from "../../controller/postgres/fiber_details/fiber_details.controller.js";

const router = express.Router();

// Full per-bobbin details for one or many bobbin numbers (fn_bobbin_all_details)
router.post("/fiber-details", getFiberDetailsC);

export default router;
