-- ============================================================================
-- GRANULAR ADMIN PERMISSIONS — GENERAL ADMIN cards + Quality "MBend Spec"
--
-- Completes the card-wise 3-level model for the last section that was still
-- all-or-nothing:
--   admin.view  →  admin.masters  →  admin.masters.<card>
--
-- General Admin "User Management" and "Role Manager" are DELIBERATELY left
-- without a leaf code — they stay admin-role-only (they manage users, roles
-- and permissions, so they must never be delegated via a permission).
--
-- Also adds quality.admin.mbend_spec so the Quality "MBend Spec" card, which
-- used to be hard admin-only, becomes permission-based like its siblings.
--
-- FRONTEND-ONLY for now: these codes drive menu/card visibility only. Backend
-- routes still use requireRole('admin') — per-route requirePermission is a
-- later phase.
--
-- Run AFTER permissions_framework_migration.sql:
--   psql -U postgres -d mes_portal -f general_admin_mbend_granular_permissions.sql
--
-- Idempotent: safe to run (and re-run) on prod.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Catalog: the per-card leaves for General Admin + Quality MBend Spec.
-- ---------------------------------------------------------------------------
INSERT INTO permissions (code, description, module, sort_order) VALUES
  -- General Admin cards (admin.masters is the section gate, already seeded) ---
  ('admin.masters.shift',               'General Admin · Shift Management card',      'admin', 710),
  ('admin.masters.department',          'General Admin · Departments card',           'admin', 711),
  ('admin.masters.customer',            'General Admin · Customer Master card',       'admin', 712),
  ('admin.masters.bobbin_color',        'General Admin · Bobbin Color card',          'admin', 713),
  ('admin.masters.material',            'General Admin · Material Master card',        'admin', 714),
  ('admin.masters.process_type',        'General Admin · Process Type card',          'admin', 715),
  ('admin.masters.order',               'General Admin · Order card',                  'admin', 716),
  ('admin.masters.preform_vendor',      'General Admin · Preform Vendor card',        'admin', 717),
  ('admin.masters.mes_config',          'General Admin · MES Config card',            'admin', 718),
  ('admin.masters.mail_config',         'General Admin · Mail Configuration card',    'admin', 719),
  ('admin.masters.stock_search',        'General Admin · Stock Search card',          'admin', 720),
  ('admin.masters.col_material',        'General Admin · Col Material Master card',    'admin', 721),
  ('admin.masters.fiber_color',         'General Admin · Fiber Color card',           'admin', 722),
  ('admin.masters.sap_log',             'General Admin · SAP Log card',               'admin', 723),
  ('admin.masters.entry_services',      'General Admin · Entry Services card',        'admin', 724),
  ('admin.masters.fiber_lock',          'General Admin · Fiber Lock / Unlock card',   'admin', 725),
  ('admin.masters.qc_data_update',      'General Admin · QC Data Update card',        'admin', 726),
  ('admin.masters.process_report_spec', 'General Admin · Process Report Spec card',   'admin', 727),
  ('admin.masters.production_report',   'General Admin · Production Report download',  'admin', 728),

  -- Quality MBend Spec (was admin-only, now a normal leaf) -------------------
  ('quality.admin.mbend_spec',          'Quality Admin · MBend Spec card',            'quality', 317)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Make them OPT-IN: strip the new leaves out of every NON-ADMIN role
--    bundle so they are granted deliberately via the Role Manager. (The
--    permissions_framework_migration already removed the whole 'admin'
--    module from non-admin roles; this also covers the quality leaf and is
--    harmless to re-run.)
-- ---------------------------------------------------------------------------
DELETE FROM role_permissions rp
USING permissions p, roles r
WHERE rp.permission_id = p.id
  AND rp.role_name     = r.name
  AND r.is_admin       = FALSE
  AND (p.code LIKE 'admin.masters.%'
       OR p.code = 'quality.admin.mbend_spec');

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
      AND (p.code LIKE 'admin.masters.%'
           OR p.code = 'quality.admin.mbend_spec');
  END IF;
END $$;

COMMIT;

-- Verify what landed:
--   SELECT code, module, sort_order FROM permissions
--    WHERE code LIKE 'admin.masters.%' OR code = 'quality.admin.mbend_spec'
--    ORDER BY module, sort_order;
-- ============================================================================
