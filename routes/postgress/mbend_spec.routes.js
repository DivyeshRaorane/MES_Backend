import express from 'express';
import { getMbendSpecC, upsertMbendSpecC } from '../../controller/postgres/mbend_spec/mbend_spec.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';
const router = express.Router();
// GET: any logged-in user. Writes: admin role (JWT is checked globally in app.js).
router.get('/admin/mbend-spec', getMbendSpecC);
router.post('/admin/mbend-spec', requireRole("admin"), upsertMbendSpecC);
export default router;
