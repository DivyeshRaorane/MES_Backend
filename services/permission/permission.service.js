import pool from '../../db/postgres.js';

/**
 * Permissions framework service — Role + Department model.
 *
 * Effective permissions for a NON-ADMIN user =
 *   UNION of role_department_permissions for (role + each of the user's departments)
 *   PLUS  per-user GRANT overrides  (user_permissions granted = true)
 *   MINUS per-user DENY  overrides  (user_permissions granted = false)
 *
 * There is NO role-wide fallback: access comes only from role+department
 * bundles and personal overrides. A user with no matching department bundle
 * (and no personal grant) has no permissions. The old `role_permissions`
 * table is no longer referenced anywhere in the framework and may be dropped.
 *
 * Admin role (role = 'admin') always bypasses all checks in middleware — here
 * it resolves to the FULL permission catalog, only for the UI catalog display.
 */

/* ── table readiness checks ── */
const tablesReady = async (client = pool) => {
  try {
    const r = await client.query(
      `SELECT COUNT(*) AS n
         FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('permissions','roles','user_permissions')`
    );
    return Number(r.rows[0]?.n) === 3;
  } catch {
    return false;
  }
};

const deptTableReady = async (client = pool) => {
  try {
    const r = await client.query(
      `SELECT COUNT(*) AS n
         FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = 'role_department_permissions'`
    );
    return Number(r.rows[0]?.n) === 1;
  } catch {
    return false;
  }
};

/**
 * Resolve effective permission codes for a user.
 *
 * Resolution order:
 *  0. Admin role → the full permission catalog (display only; admin bypasses).
 *  1. UNION of role_department_permissions for (role + user's departments).
 *  2. Apply user_permissions overrides on top (grant adds, deny removes).
 *  (No role_permissions fallback — role+department + personal only.)
 *
 * @param {string} empId
 * @returns {Promise<string[]>}
 */
export const getEffectivePermissions = async (empId) => {
  if (!empId) return [];
  try {
    if (!(await tablesReady())) return [];

    /* ── Get user's role + departments ── */
    const userRes = await pool.query(
      `SELECT u.role,
              COALESCE(
                array_agg(ud.department_id) FILTER (WHERE ud.department_id IS NOT NULL),
                '{}'::int[]
              ) AS dept_ids
         FROM users u
         LEFT JOIN user_departments ud ON ud.emp_id = u.emp_id
         LEFT JOIN departments d ON d.id = ud.department_id AND d.disable = false
        WHERE u.emp_id = $1
        GROUP BY u.role`,
      [empId]
    );

    if (!userRes.rows.length) return [];
    const { role: roleName, dept_ids } = userRes.rows[0];
    if (!roleName) return [];

    /* ── 0. Admin → full catalog (display only; admin bypasses in middleware) ── */
    if (String(roleName).toLowerCase() === 'admin') {
      const allRes = await pool.query(`SELECT code FROM permissions`);
      return allRes.rows.map(r => r.code);
    }

    let grantCodes = [];

    /* ── 1. Role + department bundles are the ONLY source of role grants ── */
    if ((await deptTableReady()) && dept_ids.length > 0) {
      const rdpRes = await pool.query(
        `SELECT DISTINCT p.code
           FROM role_department_permissions rdp
           JOIN permissions p ON p.id = rdp.permission_id
          WHERE rdp.role_name    = $1
            AND rdp.department_id = ANY($2::int[])`,
        [roleName, dept_ids]
      );
      grantCodes = rdpRes.rows.map(r => r.code);
    }

    /* ── 2. Apply per-user overrides ── */
    const overrides = await pool.query(
      `SELECT p.code, up.granted
         FROM user_permissions up
         JOIN permissions p ON p.id = up.permission_id
        WHERE up.emp_id = $1`,
      [empId]
    );

    const effective = new Set(grantCodes);
    for (const o of overrides.rows) {
      if (o.granted) effective.add(o.code);
      else effective.delete(o.code);  // deny always wins
    }

    return [...effective];
  } catch (err) {
    console.error('getEffectivePermissions error:', err.message);
    return [];
  }
};

/**
 * Full permission context — used at login and GET /me/permissions.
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
    scope:      user.data_scope || 'global',
    role:       user.role       || null,
    emp_name:   user.emp_name   || null,
    is_active:  user.is_active  ?? null,
    departments: deptRes.rows.map(d => ({ id: d.id, name: d.d_name })),
  };
};

/** Full permission catalog. */
export const listPermissions = async () => {
  if (!(await tablesReady())) return [];
  const r = await pool.query(
    `SELECT id, code, description, module, sort_order
       FROM permissions ORDER BY sort_order, code`
  );
  return r.rows;
};

/** All roles. */
export const listRoles = async () => {
  if (!(await tablesReady())) return [];
  const r = await pool.query(`SELECT id, name, is_admin FROM roles ORDER BY name`);
  return r.rows;
};

/** Per-user overrides. */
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

/** Replace per-user overrides. */
export const setUserOverrides = async ({ empId, overrides = [], grantedBy }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM user_permissions WHERE emp_id = $1`, [empId]);
    for (const o of overrides) {
      const codeRes = await client.query(
        `SELECT id FROM permissions WHERE code = $1`, [o.code]
      );
      const permId = codeRes.rows[0]?.id;
      if (!permId) continue;
      await client.query(
        `INSERT INTO user_permissions (emp_id, permission_id, granted, note, granted_by)
         VALUES ($1,$2,$3,$4,$5)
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

/* ══════════════════════════════════════════════════════════
   ROLE + DEPARTMENT PERMISSION BUNDLES
══════════════════════════════════════════════════════════ */

/**
 * Get all role+department combinations that have bundles defined.
 * Returns grouped structure for the Role Manager UI.
 */
export const listRoleDeptBundles = async () => {
  if (!(await deptTableReady())) return [];
  const r = await pool.query(
    `SELECT rdp.role_name, rdp.department_id, d.d_name AS dept_name,
            COUNT(rdp.permission_id) AS permission_count
       FROM role_department_permissions rdp
       JOIN departments d ON d.id = rdp.department_id
      GROUP BY rdp.role_name, rdp.department_id, d.d_name
      ORDER BY rdp.role_name, d.d_name`
  );
  return r.rows;
};

/**
 * Get permission codes for a specific role + department combination.
 */
export const getRoleDeptPermissions = async (roleName, departmentId) => {
  if (!(await deptTableReady())) return [];
  const r = await pool.query(
    `SELECT p.code
       FROM role_department_permissions rdp
       JOIN permissions p ON p.id = rdp.permission_id
      WHERE rdp.role_name     = $1
        AND rdp.department_id = $2`,
    [roleName, Number(departmentId)]
  );
  return r.rows.map(row => row.code);
};

/**
 * Replace the permission bundle for a role + department combination.
 * Audit-logged by the caller.
 */
export const setRoleDeptPermissions = async ({ roleName, departmentId, permissions = [], grantedBy }) => {
  if (!(await deptTableReady())) throw new Error('role_department_permissions table not found — run migration');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    /* remove old bundle for this role+dept */
    await client.query(
      `DELETE FROM role_department_permissions
        WHERE role_name = $1 AND department_id = $2`,
      [roleName, Number(departmentId)]
    );

    /* insert new bundle */
    for (const code of [...new Set(permissions)]) {
      const p = await client.query(`SELECT id FROM permissions WHERE code = $1`, [code]);
      if (!p.rows[0]) continue;
      await client.query(
        `INSERT INTO role_department_permissions
           (role_name, department_id, permission_id, granted_by)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (role_name, department_id, permission_id) DO NOTHING`,
        [roleName, Number(departmentId), p.rows[0].id, grantedBy || null]
      );
    }

    await client.query('COMMIT');
    return await getRoleDeptPermissions(roleName, departmentId);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};
