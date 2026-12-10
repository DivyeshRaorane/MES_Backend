import express from 'express';
import { createDrawShiftPlanC, getDrawShiftPlanByDateShiftC } from '../../controller/postgres/draw_shift_plan/draw_shift_plan.controller.js';

const router = express.Router();

router.post('/drawshiftplan', createDrawShiftPlanC);
router.get('/drawshiftplan', getDrawShiftPlanByDateShiftC);

export default router;
