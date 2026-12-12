import {
  listRoleDeptBundles,
  getRoleDeptPermissions,
  setRoleDeptPermissions,
} from '../../../services/permission/permission.service.js';
import { writeAudit } from '../../../services/audit/audit.service.js';
import pool from '../../../db/postgres.js';

/**
 * GET /admin/role-dept-permissions
 * All role+department combinations that have bundles defined.
 */
export const listRoleDeptBundlesC = async (req, res) => {
  try {
    const data = await listRoleDeptBundles();
    return res.status(200).json({ success: true, message: 'Role-dept bundles fetched', data });
  } catch (err) {
    console.error('listRoleDeptBundlesC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * GET /admin/role-dept-permissions/:role_name/:department_id
 * Permission codes for one role + department combination.
 */
export const getRoleDeptPermissionsC = async (req, res) => {
  try {
    const { role_name, department_id } = req.params;

    // validate role exists
    const roleRes = await pool.query(`SELECT name, is_admin FROM roles WHERE name = $1`, [role_name]);
    if (!roleRes.rows.length) {
      return res.status(404).json({ success: false, message: 'Role not found' });
    }

    // validate department exists
    const deptRes = await pool.query(`SELECT id, d_name FROM departments WHERE id = $1`, [Number(department_id)]);
    if (!deptRes.rows.length) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }

    const permissions = await getRoleDeptPermissions(role_name, department_id);

    return res.status(200).json({
      success: true,
      message: 'Role-dept permissions fetched',
      data: {
        role_name,
        department_id: Number(department_id),
        department_name: deptRes.rows[0].d_name,
        is_admin: roleRes.rows[0].is_admin,
        permissions,
      },
    });
  } catch (err) {
    console.error('getRoleDeptPermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * PUT /admin/role-dept-permissions/:role_name/:department_id
 * body: { permissions: [codes] }
 * Replaces the bundle for this role + department. Admin-only. Audit-logged.
 */
export const setRoleDeptPermissionsC = async (req, res) => {
  try {
    const { role_name, department_id } = req.params;
    const { permissions = [] } = req.body || {};

    // validate role
    const roleRes = await pool.query(`SELECT name, is_admin FROM roles WHERE name = $1`, [role_name]);
    if (!roleRes.rows.length) {
      return res.status(404).json({ success: false, message: 'Role not found' });
    }
    if (roleRes.rows[0].is_admin) {
      return res.status(400).json({
        success: false,
        message: "Admin role bypasses all checks — no bundle needed",
      });
    }

    // validate department
    const deptRes = await pool.query(`SELECT id, d_name FROM departments WHERE id = $1`, [Number(department_id)]);
    if (!deptRes.rows.length) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }

    // get before state for audit
    const before = await getRoleDeptPermissions(role_name, department_id);

    const after = await setRoleDeptPermissions({
      roleName:     role_name,
      departmentId: department_id,
      permissions,
      grantedBy:    req.user?.emp_id,
    });

    await writeAudit({
      emp_id:     req.user?.emp_id,
      action:     'GRANT',
      resource:   'admin/role-dept-permissions',
      entity_id:  `${role_name}:${deptRes.rows[0].d_name}`,
      status:     200,
      ip:         req.ip,
      user_agent: req.headers?.['user-agent'],
      details:    { role_name, department_id: Number(department_id), before, after },
    });

    return res.status(200).json({
      success: true,
      message: `Bundle updated for ${role_name} + ${deptRes.rows[0].d_name} (${after.length} permission(s))`,
      data: {
        role_name,
        department_id: Number(department_id),
        department_name: deptRes.rows[0].d_name,
        permissions: after,
      },
    });
  } catch (err) {
    console.error('setRoleDeptPermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: err.message || 'Internal server error' });
  }
};

/**
 * DELETE /admin/role-dept-permissions/:role_name/:department_id
 * Remove the entire bundle for a role + department combination.
 * After deletion, users on that role+department get no access from the role
 * (there is no role-wide fallback) — only their per-user grants remain.
 */
export const deleteRoleDeptBundleC = async (req, res) => {
  try {
    const { role_name, department_id } = req.params;

    const deptRes = await pool.query(`SELECT d_name FROM departments WHERE id = $1`, [Number(department_id)]);
    const deptName = deptRes.rows[0]?.d_name || department_id;

    await pool.query(
      `DELETE FROM role_department_permissions
        WHERE role_name = $1 AND department_id = $2`,
      [role_name, Number(department_id)]
    );

    await writeAudit({
      emp_id:    req.user?.emp_id,
      action:    'DELETE',
      resource:  'admin/role-dept-permissions',
      entity_id: `${role_name}:${deptName}`,
      status:    200,
      ip:        req.ip,
      user_agent: req.headers?.['user-agent'],
      details:   { role_name, department_id: Number(department_id) },
    });

    return res.status(200).json({
      success: true,
      message: `Bundle for ${role_name} + ${deptName} deleted. Role now falls back to default bundle.`,
    });
  } catch (err) {
    console.error('deleteRoleDeptBundleC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
