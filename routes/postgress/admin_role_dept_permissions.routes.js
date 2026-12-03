import express from 'express';
import {
  listRoleDeptBundlesC,
  getRoleDeptPermissionsC,
  setRoleDeptPermissionsC,
  deleteRoleDeptBundleC,
} from '../../controller/postgres/admin/admin_role_dept_permissions.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// All reads: any logged-in user (admin UI needs to read to display)
// All writes: admin role only

// GET  all defined role+dept bundles
router.get('/admin/role-dept-permissions',
  listRoleDeptBundlesC);

// GET  one role+dept bundle
router.get('/admin/role-dept-permissions/:role_name/:department_id',
  getRoleDeptPermissionsC);

// PUT  replace bundle for role+dept  (admin only)
router.put('/admin/role-dept-permissions/:role_name/:department_id',
  requireRole('admin'),
  setRoleDeptPermissionsC);

// DELETE  remove entire bundle for role+dept  (admin only)
router.delete('/admin/role-dept-permissions/:role_name/:department_id',
  requireRole('admin'),
  deleteRoleDeptBundleC);

export default router;
