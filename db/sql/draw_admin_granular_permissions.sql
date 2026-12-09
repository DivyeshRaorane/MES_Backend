-- ============================================================================
-- GRANULAR ADMIN PERMISSIONS — DRAW MODULE (template)
--
-- Introduces the 3-level admin permission model:
--   admin.view                      -> can see the ADMIN menu at all
--     draw.admin                    -> can see the "Draw Admin" section
--       draw.admin.<card>           -> can see/use one card (view + create/update)
--
-- A user sees a Draw Admin card only when they hold ALL THREE levels
-- (admin.view + draw.admin + the leaf). The 'admin' role bypasses every
-- check in code, so it is unaffected.
--
-- Run AFTER permissions_framework_migration.sql:
--   psql -U postgres -d mes_portal -f draw_admin_granular_permissions.sql
--
-- Idempotent: safe to re-run.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Catalog: the menu gate + the per-card leaves for Draw.
-- ---------------------------------------------------------------------------
INSERT INTO permissions (code, description, module, sort_order) VALUES
  ('admin.view',                       'See the Admin menu',               'admin', 699),
  ('draw.admin.draw_user',             'Draw Admin · Draw Users card',             'draw', 111),
  ('draw.admin.draw_tower',            'Draw Admin · Draw Towers card',            'draw', 112),
  ('draw.admin.fiber_cut_indication',  'Draw Admin · Fiber Cut Indication card',   'draw', 113),
  ('draw.admin.fiber_cut_reason',      'Draw Admin · Fiber Cut Reasons card',      'draw', 114),
  ('draw.admin.winding_observation',   'Draw Admin · Winding Observations card',   'draw', 115),
  ('draw.admin.special_remark',        'Draw Admin · Draw Special Remark card',    'draw', 116)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Make these OPT-IN: strip the admin-gate, the Draw section and the new
--    leaves out of every NON-ADMIN role bundle. (The permissive seed grants
--    draw.admin to everyone; without this, every role would see Draw Admin
--    the moment the UI gate is removed.)
--
--    After this, department-admin access is granted deliberately through the
--    Role Manager — either as a per-user override or a role+department bundle:
--      admin.view + draw.admin + draw.admin.draw_user  (for a Draw-user admin)
-- ---------------------------------------------------------------------------
DELETE FROM role_permissions rp
USING permissions p, roles r
WHERE rp.permission_id = p.id
  AND rp.role_name     = r.name
  AND r.is_admin       = FALSE
  AND (p.code = 'admin.view'
       OR p.code = 'draw.admin'
       OR p.code LIKE 'draw.admin.%');

-- Also clear any role+department bundles that reference them (if that table exists).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema = 'public' AND table_name = 'role_department_permissions') THEN
    DELETE FROM role_department_permissions rdp
    USING permissions p, roles r
    WHERE rdp.permission_id = p.id
      AND rdp.role_name     = r.name
      AND r.is_admin        = FALSE
      AND (p.code = 'admin.view'
           OR p.code = 'draw.admin'
           OR p.code LIKE 'draw.admin.%');
  END IF;
END $$;

COMMIT;

-- ============================================================================
-- To grant a Draw-user department admin to employee E1001, via per-user override:
--   INSERT INTO user_permissions (emp_id, permission_id, granted, granted_by)
--   SELECT 'E1001', id, TRUE, 'manual'
--     FROM permissions
--    WHERE code IN ('admin.view','draw.admin','draw.admin.draw_user')
--   ON CONFLICT (emp_id, permission_id) DO UPDATE SET granted = TRUE;
-- (The Role Manager UI does exactly this.)
-- ============================================================================
