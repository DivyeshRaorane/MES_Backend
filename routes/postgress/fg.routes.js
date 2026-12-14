import express from 'express';
import { validateColorC, submitColorC, validateRewindC, submitRewindC, fiberInformationC, dispatchScanC } from '../../controller/postgres/fg/fg.controller.js';
import { getJobCardChangeBobbinsC, updateJobCardChangeColorC } from '../../controller/postgres/fg/fg_jobcard_change.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

router.get('/fg/color/validate/:bobbin_no', validateColorC);
router.post('/fg/color/submit', submitColorC);
router.get('/fg/rewind/validate/:bobbin_no', validateRewindC);
router.post('/fg/rewind/submit', submitRewindC);
router.get('/fg/fiber-information', fiberInformationC);
router.get('/fg/dispatch-scan/:bobbin_no', dispatchScanC);

// FG Admin → Job Card Change (read for any logged-in user, write = admin)
router.get('/admin/fg/jobcard-change/:col_jcard_no', getJobCardChangeBobbinsC);
router.put('/admin/fg/jobcard-change/:fg_color_id', requireRole("admin"), updateJobCardChangeColorC);

export default router;
