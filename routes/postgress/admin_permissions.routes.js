import express from 'express';
import {
  listPermissionsC,
  listRolesC,
  getUserPermissionsC,
  setUserPermissionsC,
} from '../../controller/postgres/admin/admin_permissions.controller.js';
import {
  listRolesWithPermissionsC,
} from '../../controller/postgres/admin/admin_role_permissions.controller.js';
import { requireRole } from '../../middleware/aut_middleware.js';

const router = express.Router();

// Same guard level as the existing admin user routes: reads open to any
// logged-in user, writes require the admin role. (No new route securing
// beyond what admin_user.routes.js already does today.)
router.get('/admin/permissions', listPermissionsC);
router.get('/admin/permissions/roles', listRolesC);
router.get('/admin/permissions/users/:emp_id', getUserPermissionsC);
router.put('/admin/permissions/users/:emp_id', requireRole('admin'), setUserPermissionsC);

// Roles list for the Role Manager (role-wide bundle removed from the model)
router.get('/admin/permission-roles', listRolesWithPermissionsC);

export default router;
