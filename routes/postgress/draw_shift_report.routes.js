import express from 'express';
import { createDrawShiftReportC, getDrawShiftReportByDateShiftC, updateDrawShiftReportC } from '../../controller/postgres/draw_shift_report/draw_shift_report.controller.js';

const router = express.Router();

router.post('/drawshiftreport', createDrawShiftReportC);
router.put('/drawshiftreport', updateDrawShiftReportC);
router.get('/drawshiftreport', getDrawShiftReportByDateShiftC);

export default router;
