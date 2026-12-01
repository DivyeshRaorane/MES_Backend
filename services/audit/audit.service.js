import pool from '../../db/postgres.js';

/**
 * Audit trail helpers (IT-audit core).
 *
 * Writes to audit_log / login_attempts (see
 * db/sql/permissions_framework_migration.sql). Both helpers are
 * fail-safe: an audit write failure must NEVER break the request being
 * audited — errors are logged to console only.
 *
 * Nothing calls writeAudit automatically yet; wire it into middleware /
 * controllers when per-route enforcement is switched on.
 */

/** Record an arbitrary business/system action. */
export const writeAudit = async ({
  emp_id = null,     // actor (null = system/scheduler)
  action,            // 'CREATE' | 'UPDATE' | 'DELETE' | 'GRANT' | 'REVOKE' | 'LOGIN' | ...
  resource = null,   // 'draw_entry', 'admin/users', 'sap/inspection-lot/ud', ...
  entity_id = null,  // bobbin_no / emp_id / order no / ...
  status = null,     // HTTP status of the action, when applicable
  ip = null,
  user_agent = null,
  details = null,    // JSON-serialisable payload summary / before-after
}) => {
  try {
    await pool.query(
      `INSERT INTO audit_log (emp_id, action, resource, entity_id, status, ip, user_agent, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        emp_id,
        action,
        resource,
        entity_id,
        status,
        ip,
        user_agent ? String(user_agent).slice(0, 255) : null,
        details ? JSON.stringify(details) : null,
      ]
    );
  } catch (err) {
    console.error('audit write failed (non-blocking):', err.message);
  }
};

/** Record a login attempt (success or failure). */
export const recordLoginAttempt = async ({ emp_id = null, ip = null, success, message = null }) => {
  try {
    await pool.query(
      `INSERT INTO login_attempts (emp_id, ip, success, message)
       VALUES ($1,$2,$3,$4)`,
      [emp_id, ip, Boolean(success), message]
    );
  } catch (err) {
    console.error('login-attempt write failed (non-blocking):', err.message);
  }
};

/** Count recent failed attempts for lockout checks (for future use). */
export const countRecentFailures = async (emp_id, ip, minutes = 15) => {
  try {
    const r = await pool.query(
      `SELECT COUNT(*) AS n
         FROM login_attempts
        WHERE success = FALSE
          AND created_at > now() - ($3 || ' minutes')::interval
          AND (emp_id = $1 OR ip = $2)`,
      [emp_id, ip, String(minutes)]
    );
    return Number(r.rows[0]?.n || 0);
  } catch {
    return 0;
  }
};
