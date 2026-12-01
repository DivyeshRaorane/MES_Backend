import { getPermissionContext } from '../../services/permission/permission.service.js';

/**
 * GET /me/permissions
 * Returns the caller's effective permissions, data scope, role and
 * departments. The client calls this on login / when it needs to re-sync
 * (grants changed mid-session).
 */
export const getMyPermissionsC = async (req, res) => {
  try {
    const empId = req.user?.emp_id;
    if (!empId) {
      return res.status(403).json({ success: false, message: 'No user on token', data: null });
    }

    const ctx = await getPermissionContext(empId);
    return res.status(200).json({
      success: true,
      message: 'Permission context fetched',
      data: ctx, // { permissions, scope, role, emp_name, is_active, departments }
    });
  } catch (err) {
    console.error('getMyPermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * GET /me
 * Minimal session introspection.
 */
export const getMeC = async (req, res) => {
  try {
    const ctx = await getPermissionContext(req.user?.emp_id);
    return res.status(200).json({
      success: true,
      message: 'Session info',
      data: {
        emp_id: req.user?.emp_id,
        role: req.user?.role,
        scope: ctx.scope,
        permissions: ctx.permissions,
        departments: ctx.departments,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
