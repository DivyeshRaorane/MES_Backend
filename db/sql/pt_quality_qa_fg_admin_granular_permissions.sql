-- ============================================================================
-- GRANULAR ADMIN PERMISSIONS — PT / QUALITY / QA / FG
--
-- Same 3-level model as draw_admin_granular_permissions.sql:
--   admin.view  →  <module>.admin  →  <module>.admin.<card>
--
-- FRONTEND-ONLY for now: these codes drive menu/card visibility (sidebar +
-- the *_admin.jsx screens). Backend routes still use requireRole('admin') —
-- per-route requirePermission enforcement is a later phase.
--
-- Run AFTER permissions_framework_migration.sql (admin.view is created by
-- draw_admin_granular_permissions.sql; re-inserted here is harmless):
--   psql -U postgres -d mes_portal -f pt_quality_qa_fg_admin_granular_permissions.sql
--
-- Idempotent: safe to re-run.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Catalog: the menu gate + per-card leaves for PT / Quality / QA / FG.
--    (Quality "MBend Spec" is intentionally admin-only → no leaf code.)
-- ---------------------------------------------------------------------------
INSERT INTO permissions (code, description, module, sort_order) VALUES
  ('admin.view',                      'See the Admin menu',                       'admin',   699),

  -- Proof Testing
  ('pt.admin.pt_user',                'PT Admin · PT Users card',                 'pt',      211),
  ('pt.admin.pt_machine',             'PT Admin · PT Machines card',              'pt',      212),
  ('pt.admin.rew_machine',            'PT Admin · Rewinding Machines card',       'pt',      213),
  ('pt.admin.color_machine',          'PT Admin · Color Machines card',           'pt',      214),

  -- Quality
  ('quality.admin.qc_user',           'Quality Admin · Quality Users card',       'quality', 311),
  ('quality.admin.d2_late_entry',     'Quality Admin · D2 Late Entry card',       'quality', 312),
  ('quality.admin.d2_chamber',        'Quality Admin · D2 Chambers card',         'quality', 313),
  ('quality.admin.h2_chamber',        'Quality Admin · H2 Chambers card',         'quality', 314),
  ('quality.admin.grade',             'Quality Admin · Grade Management card',    'quality', 315),
  ('quality.admin.rew_reason',        'Quality Admin · Rewinding Reasons card',   'quality', 316),

  -- Quality Assurance
  ('qa.admin.qa_user',                'QA Admin · QA Users card',                 'qa',      407),
  ('qa.admin.testing_standard',       'QA Admin · Testing Standards card',        'qa',      408),

  -- Finish Goods
  ('fg.admin.fg_user',                'FG Admin · FG Users card',                 'fg',      511),
  ('fg.admin.tray_management',        'FG Admin · Tray Management card',          'fg',      512)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Make these OPT-IN: strip the admin gate, the four sections and their
--    leaves out of every NON-ADMIN role bundle. Access is then granted
--    deliberately via the Role Manager, e.g. for a Quality-grade admin:
--      admin.view + quality.admin + quality.admin.grade
-- ---------------------------------------------------------------------------
DELETE FROM role_permissions rp
USING permissions p, roles r
WHERE rp.permission_id = p.id
  AND rp.role_name     = r.name
  AND r.is_admin       = FALSE
  AND (p.code = 'admin.view'
       OR p.code IN ('pt.admin','quality.admin','qa.admin','fg.admin')
       OR p.code LIKE 'pt.admin.%'
       OR p.code LIKE 'quality.admin.%'
       OR p.code LIKE 'qa.admin.%'
       OR p.code LIKE 'fg.admin.%');

-- Same for role+department bundles, if that table exists.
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
           OR p.code IN ('pt.admin','quality.admin','qa.admin','fg.admin')
           OR p.code LIKE 'pt.admin.%'
           OR p.code LIKE 'quality.admin.%'
           OR p.code LIKE 'qa.admin.%'
           OR p.code LIKE 'fg.admin.%');
  END IF;
END $$;

COMMIT;
