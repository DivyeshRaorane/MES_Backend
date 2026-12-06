-- Permission for the "Process Report" tab on the dashboard.
-- Admins always see it. Grant it to other roles (e.g. management) as needed.
INSERT INTO permissions (code, description, module, sort_order) VALUES
  ('process.view', 'Dashboard: Process Report tab', 'dashboard', 13)
ON CONFLICT (code) DO NOTHING;

-- Example: give it to a role (change 'management' to your role name)
-- INSERT INTO role_permissions (role_name, permission_id)
-- SELECT 'management', id FROM permissions WHERE code = 'process.view'
-- ON CONFLICT DO NOTHING;
