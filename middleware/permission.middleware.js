import pool from '../db/postgres.js';
import { getEffectivePermissions } from '../services/permission/permission.service.js';

/**
 * Permission & scope middleware factory.
 *
 * IMPORTANT (per current instructions): NOTHING is wired to any route yet.
 * These middlewares are the enforcement tools for the next phase, when the
 * per-route permission list is provided.
 *
 * Usage (next phase):
 *   import { requirePermission, requireScope } from '../middleware/permission.middleware.js';
 *
 *   router.post('/drawentry',
 *     requirePermission('draw.spoolentry'),          // authMiddleware already runs globally
 *     drawEntryC);
 *
 *   router.get('/dashboard/draw-towers',
 *     requirePermission('dashboard.view'),
 *     requireScope('department'),                    // min scope required
 *     getDrawTowersDashboardC);
 *
 * Behaviour notes:
 * - The JWT (signed at login) carries role + scope + a snapshot of
 *   permissions, BUT the middleware re-resolves permissions from the DB on
 *   every call, so grants/revocations apply immediately without re-login.
 * - 401 = not authenticated (global gate handles this).
 * - 403 = authenticated, missing permission / insufficient scope.
 * - If the permission tables are not migrated yet, the middleware FAILS OPEN
 *   (allows the request) so the API keeps working pre-migration. Flip
 *   FAIL_OPEN to false once every route that needs it is migrated.
 */

const FAIL_OPEN_UNTIL_MIGRATED = true;

const tablesReady = async () => {
  try {
    const r = await pool.query(
      `SELECT COUNT(*) AS n
         FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('permissions','user_permissions')`
    );
    return Number(r.rows[0]?.n) === 2;
  } catch {
    return false;
  }
};

/**
 * Require a permission code.
 * Admins always pass (kept from the previous requireQcModuleAccess behaviour).
 */
export const requirePermission = (permissionCode) => {
  return async (req, res, next) => {
    try {
      const role = String(req.user?.role || '').toLowerCase();

      if (role === 'admin') return next();

      if (FAIL_OPEN_UNTIL_MIGRATED && !(await tablesReady())) {
        return next();
      }

      const empId = req.user?.emp_id;
      if (!empId) {
        return res.status(403).json({ status: 403, message: 'Forbidden: no user on token', data: null });
      }

      const permissions = await getEffectivePermissions(empId);
      if (!permissions.includes(permissionCode)) {
        return res.status(403).json({
          status: 403,
          message: `Forbidden: missing permission '${permissionCode}'`,
          data: null,
        });
      }

      // stash for controllers (e.g. scope-aware queries)
      req.permissions = permissions;
      next();
    } catch (err) {
      console.error('requirePermission error:', err.message);
      return res.status(500).json({ status: 500, message: 'Something went wrong', data: null });
    }
  };
};

/**
 * Require ANY of the given permission codes (OR).
 *   requireAnyPermission('admin.masters.fiber_color', 'admin.masters')
 * Passes if the user holds at least one. Admins always pass.
 * Matches the frontend convention: can(['a','b']) means ANY.
 */
export const requireAnyPermission = (...codes) => {
  return async (req, res, next) => {
    try {
      const role = String(req.user?.role || '').toLowerCase();
      if (role === 'admin') return next();

      if (FAIL_OPEN_UNTIL_MIGRATED && !(await tablesReady())) return next();

      const empId = req.user?.emp_id;
      if (!empId) {
        return res.status(403).json({ status: 403, message: 'Forbidden: no user on token', data: null });
      }

      const permissions = await getEffectivePermissions(empId);
      if (!codes.some(c => permissions.includes(c))) {
        return res.status(403).json({
          status: 403,
          message: `Forbidden: need one of '${codes.join("', '")}'`,
          data: null,
        });
      }

      req.permissions = permissions;
      next();
    } catch (err) {
      console.error('requireAnyPermission error:', err.message);
      return res.status(500).json({ status: 500, message: 'Something went wrong', data: null });
    }
  };
};

/**
 * Require ALL of the given permission codes (AND), in a single call.
 *   requireAllPermissions('admin.masters', 'admin.masters.fiber_color')
 * Passes only if the user holds every code. Admins always pass.
 * (Equivalent to stacking requirePermission() calls, but resolves once.)
 */
export const requireAllPermissions = (...codes) => {
  return async (req, res, next) => {
    try {
      const role = String(req.user?.role || '').toLowerCase();
      if (role === 'admin') return next();

      if (FAIL_OPEN_UNTIL_MIGRATED && !(await tablesReady())) return next();

      const empId = req.user?.emp_id;
      if (!empId) {
        return res.status(403).json({ status: 403, message: 'Forbidden: no user on token', data: null });
      }

      const permissions = await getEffectivePermissions(empId);
      const missing = codes.filter(c => !permissions.includes(c));
      if (missing.length) {
        return res.status(403).json({
          status: 403,
          message: `Forbidden: missing permission(s) '${missing.join("', '")}'`,
          data: null,
        });
      }

      req.permissions = permissions;
      next();
    } catch (err) {
      console.error('requireAllPermissions error:', err.message);
      return res.status(500).json({ status: 500, message: 'Something went wrong', data: null });
    }
  };
};

/**
 * Require a minimum data scope.
 *   'self'       < 'department' < 'global'
 * Useful for dashboard / report endpoints (next phase).
 */
const SCOPE_RANK = { self: 1, department: 2, global: 3 };

export const requireScope = (minScope) => {
  return async (req, res, next) => {
    try {
      if (FAIL_OPEN_UNTIL_MIGRATED && !(await tablesReady())) return next();

      const role = String(req.user?.role || '').toLowerCase();
      if (role === 'admin') {
        req.user.scope = 'global';
        return next();
      }

      let userScope = req.user?.scope;
      if (!userScope) {
        const r = await pool.query(
          `SELECT data_scope FROM users WHERE emp_id = $1`,
          [req.user?.emp_id]
        );
        userScope = r.rows[0]?.data_scope || 'global';
      }

      if ((SCOPE_RANK[userScope] || 0) < (SCOPE_RANK[minScope] || 0)) {
        return res.status(403).json({
          status: 403,
          message: `Forbidden: requires '${minScope}' data scope (you have '${userScope}')`,
          data: null,
        });
      }

      req.user.scope = userScope;
      next();
    } catch (err) {
      console.error('requireScope error:', err.message);
      return res.status(500).json({ status: 500, message: 'Something went wrong', data: null });
    }
  };
};
