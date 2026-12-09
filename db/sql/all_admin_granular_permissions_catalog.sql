-- ============================================================================
-- ALL GRANULAR ADMIN PERMISSIONS — single insert file (PROD-safe)
--
-- Adds every new permission code for the 3-level Admin model:
--   admin.view  →  <module>.admin  →  <module>.admin.<card>
--
-- Covers: Draw, Proof Testing, Quality, QA, Finish Goods.
-- INSERT-ONLY and idempotent: ON CONFLICT (code) DO NOTHING means any row
-- that already exists is silently skipped. Safe to run (and re-run) on prod.
--
-- Pre-req: the `permissions` table must already exist
-- (permissions_framework_migration.sql).
--   psql -U postgres -d <db> -f all_admin_granular_permissions_catalog.sql
-- ============================================================================

BEGIN;

INSERT INTO permissions (code, description, module, sort_order) VALUES
  -- Admin menu gate ----------------------------------------------------------
  ('admin.view',                      'See the Admin menu',                       'admin',   699),

  -- Draw Admin cards ---------------------------------------------------------
  ('draw.admin.draw_user',            'Draw Admin · Draw Users card',             'draw',    111),
  ('draw.admin.draw_tower',           'Draw Admin · Draw Towers card',            'draw',    112),
  ('draw.admin.fiber_cut_indication', 'Draw Admin · Fiber Cut Indication card',   'draw',    113),
  ('draw.admin.fiber_cut_reason',     'Draw Admin · Fiber Cut Reasons card',      'draw',    114),
  ('draw.admin.winding_observation',  'Draw Admin · Winding Observations card',   'draw',    115),
  ('draw.admin.special_remark',       'Draw Admin · Draw Special Remark card',    'draw',    116),

  -- Proof Testing Admin cards ------------------------------------------------
  ('pt.admin.pt_user',                'PT Admin · PT Users card',                 'pt',      211),
  ('pt.admin.pt_machine',             'PT Admin · PT Machines card',              'pt',      212),
  ('pt.admin.rew_machine',            'PT Admin · Rewinding Machines card',       'pt',      213),
  ('pt.admin.color_machine',          'PT Admin · Color Machines card',           'pt',      214),

  -- Quality Admin cards ------------------------------------------------------
  ('quality.admin.qc_user',           'Quality Admin · Quality Users card',       'quality', 311),
  ('quality.admin.d2_late_entry',     'Quality Admin · D2 Late Entry card',       'quality', 312),
  ('quality.admin.d2_chamber',        'Quality Admin · D2 Chambers card',         'quality', 313),
  ('quality.admin.h2_chamber',        'Quality Admin · H2 Chambers card',         'quality', 314),
  ('quality.admin.grade',             'Quality Admin · Grade Management card',    'quality', 315),
  ('quality.admin.rew_reason',        'Quality Admin · Rewinding Reasons card',   'quality', 316),

  -- QA Admin cards -----------------------------------------------------------
  ('qa.admin.qa_user',                'QA Admin · QA Users card',                 'qa',      407),

  -- Finish Goods Admin cards -------------------------------------------------
  ('fg.admin.fg_user',                'FG Admin · FG Users card',                 'fg',      511),
  ('fg.admin.tray_management',        'FG Admin · Tray Management card',          'fg',      512)
ON CONFLICT (code) DO NOTHING;

COMMIT;

-- Verify what landed:
--   SELECT code, module, sort_order FROM permissions
--    WHERE code = 'admin.view' OR code LIKE '%.admin.%'
--    ORDER BY module, sort_order;
-- ============================================================================
