import {
  listPermissions,
  listRoles,
  getUserOverrides,
  setUserOverrides,
  getEffectivePermissions,
} from '../../../services/permission/permission.service.js';
import { writeAudit } from '../../../services/audit/audit.service.js';

/** GET /admin/permissions — full permission catalog */
export const listPermissionsC = async (req, res) => {
  try {
    const data = await listPermissions();
    return res.status(200).json({ success: true, message: 'Permissions fetched', data });
  } catch (err) {
    console.error('listPermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/** GET /admin/permissions/roles — role list */
export const listRolesC = async (req, res) => {
  try {
    const data = await listRoles();
    return res.status(200).json({ success: true, message: 'Roles fetched', data });
  } catch (err) {
    console.error('listRolesC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/** GET /admin/permissions/users/:emp_id — effective perms + overrides for one user */
export const getUserPermissionsC = async (req, res) => {
  try {
    const { emp_id } = req.params;
    const [effective, overrides] = await Promise.all([
      getEffectivePermissions(emp_id),
      getUserOverrides(emp_id),
    ]);
    return res.status(200).json({
      success: true,
      message: 'User permissions fetched',
      data: { emp_id, effective, overrides },
    });
  } catch (err) {
    console.error('getUserPermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * PUT /admin/permissions/users/:emp_id
 * body: { overrides: [{ code, granted, note }] }
 * Replaces the user's per-user overrides. Audit-logged with the actor.
 */
export const setUserPermissionsC = async (req, res) => {
  try {
    const { emp_id } = req.params;
    const { overrides } = req.body || {};
    if (!Array.isArray(overrides)) {
      return res.status(400).json({
        success: false,
        message: "Body must contain an 'overrides' array: [{ code, granted, note }]",
      });
    }

    const data = await setUserOverrides({
      empId: emp_id,
      overrides,
      grantedBy: req.user?.emp_id,
    });

    await writeAudit({
      emp_id: req.user?.emp_id,
      action: 'GRANT', // GRANT/REVOKE batch — details carry each override
      resource: 'admin/permissions',
      entity_id: emp_id,
      status: 200,
      ip: req.ip,
      user_agent: req.headers?.['user-agent'],
      details: { overrides },
    });

    return res.status(200).json({
      success: true,
      message: 'User permission overrides saved',
      data,
    });
  } catch (err) {
    console.error('setUserPermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
