import express from 'express';
import { validateColorC, submitColorC, validateRewindC, submitRewindC, fiberInformationC, dispatchScanC, saveDispatchScanDraftC, getDispatchScanDraftC, deleteDispatchScanDraftC, clearDispatchScanDraftC } from '../../controller/postgres/fg/fg.controller.js';
import { getJobCardChangeBobbinsC, updateJobCardChangeColorC } from '../../controller/postgres/fg/fg_jobcard_change.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

router.get('/fg/color/validate/:bobbin_no', validateColorC);
router.post('/fg/color/submit', submitColorC);
router.get('/fg/rewind/validate/:bobbin_no', validateRewindC);
router.post('/fg/rewind/submit', submitRewindC);
router.get('/fg/fiber-information', fiberInformationC);

// Dispatch Scan draft (shared list). Declared BEFORE the /:bobbin_no param
// route so "/draft" is not captured as a bobbin_no.
router.get('/fg/dispatch-scan/draft', getDispatchScanDraftC);
router.post('/fg/dispatch-scan/draft', saveDispatchScanDraftC);
router.delete('/fg/dispatch-scan/draft', clearDispatchScanDraftC);
router.delete('/fg/dispatch-scan/draft/:bobbin_no', deleteDispatchScanDraftC);

router.get('/fg/dispatch-scan/:bobbin_no', dispatchScanC);

// FG Admin → Job Card Change (read for any logged-in user, write = admin)
router.get('/admin/fg/jobcard-change/:col_jcard_no', getJobCardChangeBobbinsC);
router.put('/admin/fg/jobcard-change/:fg_color_id', requireRole("admin"), updateJobCardChangeColorC);

export default router;
