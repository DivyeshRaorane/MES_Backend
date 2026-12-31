import express from 'express';
import { createTestingStandardAdminC, updateTestingStandardAdminC } from '../../controller/postgres/admin/testing_standard_admin.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// Writes: admin role (JWT is checked globally in app.js).
router.post('/admin/testing-standards', requireRole("admin"), createTestingStandardAdminC);
router.put('/admin/testing-standards/:testing_standard_id', requireRole("admin"), updateTestingStandardAdminC);

export default router;
