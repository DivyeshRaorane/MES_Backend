-- ============================================================================
-- MIGRATION: Add role_department_permissions table
-- Role + Department = Permission bundle
--
-- Run against mes_portal AFTER fresh_install.sql has already been run.
-- Safe to re-run (IF NOT EXISTS).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS role_department_permissions (
    id            SERIAL PRIMARY KEY,
    role_name     VARCHAR(50) NOT NULL REFERENCES roles(name)       ON DELETE CASCADE,
    department_id INT         NOT NULL REFERENCES departments(id)   ON DELETE CASCADE,
    permission_id INT         NOT NULL REFERENCES permissions(id)   ON DELETE CASCADE,
    granted_by    VARCHAR(50),
    created_at    TIMESTAMPTZ DEFAULT now(),
    UNIQUE (role_name, department_id, permission_id)
);

CREATE INDEX IF NOT EXISTS idx_rdp_role_dept
    ON role_department_permissions (role_name, department_id);

COMMIT;

-- ============================================================================
-- TABLE STRUCTURE
--
-- role_department_permissions
--   id            SERIAL PK
--   role_name     → roles.name        e.g. 'supervisor'
--   department_id → departments.id    e.g. 1 (Draw)
--   permission_id → permissions.id    e.g. 3 (draw.spoolentry)
--   granted_by    VARCHAR             who made the change
--   created_at    TIMESTAMPTZ
--   UNIQUE (role_name, department_id, permission_id)
--
-- Resolution order at login:
--   1. role_department_permissions for user's role + each of their departments
--      (UNION of all matching combinations)
--   2. Fall back to role_permissions if no dept-specific bundle exists for that role
--   3. user_permissions overrides always applied on top (grant adds, deny removes)
-- ============================================================================
