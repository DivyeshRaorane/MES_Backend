-- QA Admin · Testing Standards card. Admins always see it; grant to QA-admin
-- roles via Admin > Permissions, or e.g.:
--   INSERT INTO role_permissions (role_name, permission_id)
--   SELECT '<role>', id FROM permissions WHERE code = 'qa.admin.testing_standard'
--   ON CONFLICT DO NOTHING;
INSERT INTO permissions (code, description, module, sort_order)
VALUES ('qa.admin.testing_standard', 'QA Admin · Testing Standards card', 'qa', 408)
ON CONFLICT (code) DO NOTHING;
