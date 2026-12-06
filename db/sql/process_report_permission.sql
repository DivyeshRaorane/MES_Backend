-- Permission for the dashboard "Process Report" tab. Admins always see the tab.
-- After running, grant it to the roles that should see it (Admin > Permissions screen),
-- or e.g.:  INSERT INTO role_permissions (role_name, permission_id)
--           SELECT 'manager', id FROM permissions WHERE code = 'process.view' ON CONFLICT DO NOTHING;
INSERT INTO permissions (code, description, module, sort_order)
VALUES ('process.view', 'Dashboard: Process Report', 'dashboard', 13)
ON CONFLICT (code) DO NOTHING;
