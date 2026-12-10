-- ============================================================================
-- GRANULAR ADMIN PERMISSION — Break Instruction card (Draw module)
--
-- Adds the leaf for the new "Break Instruction" Draw Admin card, following the
-- same 3-level model as draw_admin_granular_permissions.sql:
--   admin.view + draw.admin + draw.admin.break_instruction
--
-- The 'admin' role bypasses every check in code, so admins see the card without
-- this grant. This makes the card grantable to department admins via Role Manager.
--
-- Idempotent: safe to re-run.
-- ============================================================================

BEGIN;

INSERT INTO permissions (code, description, module, sort_order) VALUES
  ('draw.admin.break_instruction', 'Draw Admin · Break Instruction card', 'draw', 117)
ON CONFLICT (code) DO NOTHING;

-- Keep it opt-in: strip the leaf from every NON-ADMIN role bundle.
DELETE FROM role_permissions rp
USING permissions p, roles r
WHERE rp.permission_id = p.id
  AND rp.role_name     = r.name
  AND r.is_admin       = FALSE
  AND p.code = 'draw.admin.break_instruction';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema = 'public' AND table_name = 'role_department_permissions') THEN
    DELETE FROM role_department_permissions rdp
    USING permissions p, roles r
    WHERE rdp.permission_id = p.id
      AND rdp.role_name     = r.name
      AND r.is_admin        = FALSE
      AND p.code = 'draw.admin.break_instruction';
  END IF;
END $$;

COMMIT;
