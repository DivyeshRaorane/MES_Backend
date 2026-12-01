import pool from '../../db/postgres.js';

/**
 * Permissions framework service.
 *
 * Effective permissions for a user =
 *   (permissions granted via the user's role)
 * + (per-user GRANT overrides)
 * - (per-user DENY overrides)        <- deny always wins
 *
 * Nothing here enforces anything. Route enforcement happens only when
 * `requirePermission()` middleware is attached to a route (see
 * middleware/permission.middleware.js). Per current instructions NO route
 * is being secured yet.
 *
 * NOTE: requires the tables from db/sql/permissions_framework_migration.sql.
 * All functions degrade gracefully (return empty) if the tables are missing,
 * so the API keeps working before the migration is run.
 */

const tablesReady = async (client = pool) => {
  try {
    const r = await client.query(
      `SELECT COUNT(*) AS n
         FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('permissions','roles','role_permissions','user_permissions')`
    );
    return Number(r.rows[0]?.n) === 4;
  } catch {
    return false;
  }
};

/**
 * Resolve the effective permission codes for a user.
 * @param {string} empId
 * @returns {Promise<string[]>} permission codes (empty array when framework not migrated)
 */
export const getEffectivePermissions = async (empId) => {
  if (!empId) return [];
  try {
    if (!(await tablesReady())) return [];

    // Role grants
    const roleRes = await pool.query(
      `SELECT u.role FROM users u WHERE u.emp_id = $1`,
      [empId]
    );
    const roleName = roleRes.rows[0]?.role;
    if (!roleName) return [];

    const grants = await pool.query(
      `SELECT p.code
         FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
        WHERE rp.role_name = $1`,
      [roleName]
    );

    const overrides = await pool.query(
      `SELECT p.code, up.granted
         FROM user_permissions up
         JOIN permissions p ON p.id = up.permission_id
        WHERE up.emp_id = $1`,
      [empId]
    );

    const effective = new Set(grants.rows.map((r) => r.code));
    for (const o of overrides.rows) {
      if (o.granted) effective.add(o.code);
      else effective.delete(o.code); // explicit deny wins
    }
    return [...effective];
  } catch (err) {
    console.error('getEffectivePermissions error:', err.message);
    return [];
  }
};

/**
 * Resolve the effective permissions AND the user's data scope + departments.
 * This is the payload served at GET /me/permissions and used to enrich login.
 */
export const getPermissionContext = async (empId) => {
  if (!empId) return { permissions: [], scope: 'global', departments: [] };

  const [permissions, userRes, deptRes] = await Promise.all([
    getEffectivePermissions(empId),
    pool.query(
      `SELECT data_scope, role, emp_name, is_active FROM users WHERE emp_id = $1`,
      [empId]
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT d.id, d.d_name
         FROM user_departments ud
         JOIN departments d ON d.id = ud.department_id
        WHERE ud.emp_id = $1 AND d.disable = false`,
      [empId]
    ).catch(() => ({ rows: [] })),
  ]);

  const user = userRes.rows[0] || {};
  return {
    permissions,
    scope: user.data_scope || 'global',
    role: user.role || null,
    emp_name: user.emp_name || null,
    is_active: user.is_active ?? null,
    departments: deptRes.rows.map((d) => ({ id: d.id, name: d.d_name })),
  };
};

/** Full permission catalog (for the admin grant UI). */
export const listPermissions = async () => {
  if (!(await tablesReady())) return [];
  const r = await pool.query(
    `SELECT id, code, description, module, sort_order
       FROM permissions ORDER BY sort_order, code`
  );
  return r.rows;
};

/** Role names known to the framework. */
export const listRoles = async () => {
  if (!(await tablesReady())) return [];
  const r = await pool.query(`SELECT id, name, is_admin FROM roles ORDER BY name`);
  return r.rows;
};

/** Per-user overrides for the admin grant UI. */
export const getUserOverrides = async (empId) => {
  if (!(await tablesReady())) return [];
  const r = await pool.query(
    `SELECT up.id, up.permission_id, p.code, up.granted, up.note, up.granted_by, up.created_at
       FROM user_permissions up
       JOIN permissions p ON p.id = up.permission_id
      WHERE up.emp_id = $1`,
    [empId]
  );
  return r.rows;
};

/**
 * Replace a user's per-user overrides (admin action; audit-logged by caller).
 * @param {object} params { empId, overrides: [{code, granted, note}], grantedBy }
 */
export const setUserOverrides = async ({ empId, overrides = [], grantedBy }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`DELETE FROM user_permissions WHERE emp_id = $1`, [empId]);

    for (const o of overrides) {
      const codeRes = await client.query(
        `SELECT id FROM permissions WHERE code = $1`,
        [o.code]
      );
      const permId = codeRes.rows[0]?.id;
      if (!permId) continue; // unknown code — skip, don't fail the batch

      await client.query(
        `INSERT INTO user_permissions (emp_id, permission_id, granted, note, granted_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (emp_id, permission_id)
         DO UPDATE SET granted = EXCLUDED.granted, note = EXCLUDED.note,
                       granted_by = EXCLUDED.granted_by`,
        [empId, permId, o.granted !== false, o.note || null, grantedBy || null]
      );
    }

    await client.query('COMMIT');
    return await getUserOverrides(empId);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};
