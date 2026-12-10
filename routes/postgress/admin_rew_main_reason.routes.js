import express from 'express';
import {
    getRewMainReasonsC,
    createRewMainReasonC,
    updateRewMainReasonC,
    setRewMainReasonStatusC,
} from '../../controller/postgres/admin/rew_main_reason_admin.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// GET: any logged-in user (the REW popup + reason admin read it). Writes: admin role.
//   GET /admin/rewmainreasons?active=true   -> enabled main reasons only
router.get('/admin/rewmainreasons', getRewMainReasonsC);
router.post('/admin/rewmainreasons', requireRole("admin"), createRewMainReasonC);
router.put('/admin/rewmainreasons/:rew_main_reason_id', requireRole("admin"), updateRewMainReasonC);
router.put('/admin/rewmainreasons/:rew_main_reason_id/status', requireRole("admin"), setRewMainReasonStatusC);

export default router;
