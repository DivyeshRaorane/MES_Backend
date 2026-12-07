import express from 'express';
import {
    getRewReasonsC,
    createRewReasonC,
    updateRewReasonC,
    setRewReasonStatusC,
} from '../../controller/postgres/admin/rew_reason_admin.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// GET: any logged-in user (the QC REW popup reads it). Writes: admin role
// (JWT is checked globally in app.js).
//   GET /admin/rewreasons?active=true   -> enabled reasons only
router.get('/admin/rewreasons', getRewReasonsC);
router.post('/admin/rewreasons', requireRole("admin"), createRewReasonC);
router.put('/admin/rewreasons/:rew_reason_id', requireRole("admin"), updateRewReasonC);
router.put('/admin/rewreasons/:rew_reason_id/status', requireRole("admin"), setRewReasonStatusC);

export default router;
