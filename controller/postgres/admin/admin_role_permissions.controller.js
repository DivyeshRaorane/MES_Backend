import pool from '../../../db/postgres.js';

/**
 * Roles list for the Role Manager UI.
 *
 * The old role-wide `role_permissions` bundle has been removed from the
 * permission model (access is now role+department + per-user only), so this
 * no longer joins that table. It returns the roles with an empty `permissions`
 * array purely to keep the existing response shape the UI consumes.
 */

/** GET /admin/permission-roles — roles (no role-wide bundle anymore) */
export const listRolesWithPermissionsC = async (req, res) => {
  try {
    const roles = await pool.query(
      `SELECT id, name, is_admin FROM roles ORDER BY name`
    );

    const data = roles.rows.map(r => ({
      id: r.id,
      name: r.name,
      is_admin: r.is_admin,
      permissions: [],
    }));

    return res.status(200).json({ success: true, message: 'Roles fetched', data });
  } catch (err) {
    console.error('listRolesWithPermissionsC error:', err.message);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
