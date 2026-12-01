import pool from '../../../db/postgres.js';
import { listPermissions } from '../../../services/permission/permission.service.js';
import { writeAudit } from '../../../services/audit/audit.service.js';

/** GET /admin/permissions/roles-list — roles with their permission bundles */
export const listRolesWithPermissionsC = async (req, res) => {
  try {
    const roles = await pool.query(
      `SELECT id, name, is_admin FROM roles ORDER BY name`
    );
    const grants = await pool.query(
      `SELECT rp.role_name, p.code
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id`
    );

    const data = roles.rows.map(r => ({
      id: r.id,
      name: r.name,
      is_admin: r.is_admin,
      permissions: grants.rows.filter(g => g.role_name === r.name).map(g => g.code),
    }));

    return res.status(200).json({ success: true, message: 'Roles fetched', data });
  } catch (err) {
    console.error('listRolesWithPermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/** GET /admin/permissions/roles-list/:role_name — one role + its bundle */
export const getRolePermissionsC = async (req, res) => {
  try {
    const { role_name } = req.params;
    const r = await pool.query(`SELECT id, name, is_admin FROM roles WHERE name = $1`, [role_name]);
    if (r.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Role not found' });
    }
    const grants = await pool.query(
      `SELECT p.code
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
        WHERE rp.role_name = $1`,
      [role_name]
    );
    return res.status(200).json({
      success: true,
      message: 'Role permissions fetched',
      data: { ...r.rows[0], permissions: grants.rows.map(g => g.code) },
    });
  } catch (err) {
    console.error('getRolePermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * PUT /admin/permissions/roles-list/:role_name
 * body: { permissions: [codes] }
 * Replaces the role bundle. Admin role always passes everything, so
 * updating it is pointless (rejected). Audit-logged.
 */
export const setRolePermissionsC = async (req, res) => {
  const client = await pool.connect();
  try {
    const { role_name } = req.params;
    const { permissions = [] } = req.body || {};

    const roleRes = await client.query(`SELECT id, is_admin FROM roles WHERE name = $1`, [role_name]);
    if (roleRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Role not found' });
    }
    if (roleRes.rows[0].is_admin) {
      return res.status(400).json({
        success: false,
        message: "The 'admin' role always has every permission — nothing to manage",
      });
    }

    const before = await client.query(
      `SELECT p.code FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
        WHERE rp.role_name = $1`,
      [role_name]
    );
    const beforeCodes = before.rows.map(r => r.code);

    await client.query('BEGIN');

    // replace the bundle
    await client.query(`DELETE FROM role_permissions WHERE role_name = $1`, [role_name]);
    for (const code of [...new Set(permissions)]) {
      const p = await client.query(`SELECT id FROM permissions WHERE code = $1`, [code]);
      if (p.rows[0]) {
        await client.query(
          `INSERT INTO role_permissions (role_name, permission_id, granted_by)
           VALUES ($1,$2,$3)
           ON CONFLICT (role_name, permission_id) DO NOTHING`,
          [role_name, p.rows[0].id, req.user?.emp_id || null]
        );
      }
    }

    await client.query('COMMIT');

    await writeAudit({
      emp_id: req.user?.emp_id,
      action: 'GRANT',
      resource: 'admin/role-permissions',
      entity_id: role_name,
      status: 200,
      ip: req.ip,
      user_agent: req.headers?.['user-agent'],
      details: { before: beforeCodes, after: [...new Set(permissions)] },
    });

    return res.status(200).json({
      success: true,
      message: `Role '${role_name}' bundle updated (${permissions.length} permission(s))`,
      data: { role_name, permissions: [...new Set(permissions)] },
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('setRolePermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  } finally {
    client.release();
  }
};
