-- ============================================================================
-- PERMISSIONS FRAMEWORK MIGRATION
-- MES Portal - role + permission + scope + audit infrastructure
--
-- Run against the `mes_portal` database:
--   psql -U postgres -d mes_portal -f permissions_framework_migration.sql
--
-- IMPORTANT: This migration is PERMISSIVE BY DESIGN. Every existing role is
-- granted every permission so that current behaviour is unchanged. Per-route
-- enforcement is turned on later by (a) removing grants from roles and
-- (b) attaching `requirePermission("<code>")` to routes.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. PERMISSION CATALOG
--    The single source of truth for every access-controlled capability.
--    code format: <module>.<capability>
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS permissions (
    id          SERIAL PRIMARY KEY,
    code        VARCHAR(100) NOT NULL UNIQUE,
    description VARCHAR(255),
    module      VARCHAR(50)  NOT NULL,          -- dashboard / draw / pt / quality / qa / fg / admin / sap ...
    sort_order  INT DEFAULT 0,
    created_at  TIMESTAMPTZ DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 2. ROLES (formalises the existing users.role string)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
    id         SERIAL PRIMARY KEY,
    name       VARCHAR(50) NOT NULL UNIQUE,     -- must match users.role values
    is_admin   BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- Widen the role check constraint: the live app already uses more roles
-- (Manager, QA Engineer, QC Inspector, ...) than the old check allowed.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role = ANY (ARRAY['admin','supervisor','user','operator','senior operator',
                             'manager','qa engineer','qc inspector']));

-- ---------------------------------------------------------------------------
-- 3. ROLE -> PERMISSION GRANTS (the "bundle" layer)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_permissions (
    id            SERIAL PRIMARY KEY,
    role_name     VARCHAR(50)  NOT NULL REFERENCES roles(name) ON DELETE CASCADE,
    permission_id INT          NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    created_at    TIMESTAMPTZ  DEFAULT now(),
    granted_by    VARCHAR(50),
    UNIQUE (role_name, permission_id)
);

-- ---------------------------------------------------------------------------
-- 4. PER-USER OVERRIDES (exceptions on top of the role bundle)
--    granted = FALSE  -> explicitly DENY  (revokes a role grant)
--    granted = TRUE   -> explicitly GRANT (adds to the role bundle)
--    No row            -> role bundle decides
--    Deny always wins over grant.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_permissions (
    id            SERIAL PRIMARY KEY,
    emp_id        VARCHAR(50) NOT NULL REFERENCES users(emp_id) ON DELETE CASCADE,
    permission_id INT         NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    granted       BOOLEAN     NOT NULL DEFAULT TRUE,
    note          VARCHAR(255),
    created_at    TIMESTAMPTZ DEFAULT now(),
    granted_by    VARCHAR(50),
    UNIQUE (emp_id, permission_id)
);

-- ---------------------------------------------------------------------------
-- 5. DATA SCOPE on users (dashboard / report data visibility)
--    global     -> plant-wide data (current behaviour)
--    department -> only data of the user's departments
--    self       -> only records created by the user
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS data_scope VARCHAR(20)
    NOT NULL DEFAULT 'global'
    CHECK (data_scope IN ('global','department','self'));

-- Token revocation: bump to invalidate all outstanding JWTs of a user.
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;

-- ---------------------------------------------------------------------------
-- 6. AUDIT TRAIL (append-only; the IT-audit core)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
    id          BIGSERIAL PRIMARY KEY,
    emp_id      VARCHAR(50),                   -- actor (nullable for system jobs)
    action      VARCHAR(100) NOT NULL,         -- LOGIN / LOGOUT / CREATE / UPDATE / DELETE / GRANT / REVOKE / SAP_POST ...
    resource    VARCHAR(100),                   -- 'draw_entry', 'admin/users', 'sap/inspection-lot/ud' ...
    entity_id   VARCHAR(100),                  -- bobbin_no / emp_id / order no ...
    status      INT,                           -- HTTP status of the action
    ip          VARCHAR(45),
    user_agent  VARCHAR(255),
    details     JSONB,                         -- before/after or payload summary
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_emp   ON audit_log (emp_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_res   ON audit_log (resource, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_time  ON audit_log (created_at DESC);

CREATE TABLE IF NOT EXISTS login_attempts (
    id          BIGSERIAL PRIMARY KEY,
    emp_id      VARCHAR(50),
    ip          VARCHAR(45),
    success     BOOLEAN NOT NULL,
    message     VARCHAR(255),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_emp ON login_attempts (emp_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip  ON login_attempts (ip, created_at DESC);

-- ============================================================================
-- SEED DATA
-- ============================================================================

-- 6a. Permission catalog
INSERT INTO permissions (code, description, module, sort_order) VALUES
  -- dashboard
  ('dashboard.view',            'View dashboard',                    'dashboard', 10),
  ('dashboard.view_all',       'See plant-wide dashboard data',     'dashboard', 11),
  ('dashboard.view_department','See only own-department dashboard', 'dashboard', 12),
  -- draw
  ('draw.view',            'Draw module visible',              'draw', 100),
  ('draw.acceptance',      'Preform acceptance entry',         'draw', 101),
  ('draw.handlejoining',   'Handle joining entry',              'draw', 102),
  ('draw.allocation',      'Preform allocation',               'draw', 103),
  ('draw.spoolentry',      'Draw spool entry',                 'draw', 104),
  ('draw.breakanalysis',   'Draw/PT break analysis',           'draw', 105),
  ('draw.shiftplan',       'Draw shift plan',                  'draw', 106),
  ('draw.timeloss',        'Draw timeloss entry',              'draw', 107),
  ('draw.shiftreport',     'Draw shift report',                'draw', 108),
  ('draw.reports',         'Draw reports',                     'draw', 109),
  ('draw.admin',           'Draw masters admin',               'draw', 110),
  -- proof testing
  ('pt.view',            'PT module visible',        'pt', 200),
  ('pt.allocation',      'PT allocation',            'pt', 201),
  ('pt.entry',           'PT entry',                 'pt', 202),
  ('pt.rewcol',          'REW/COL entry',            'pt', 203),
  ('pt.breakanalysis',   'PT break analysis',        'pt', 204),
  ('pt.reports',         'PT reports',               'pt', 205),
  ('pt.admin',           'PT masters admin',         'pt', 206),
  -- quality (QC)
  ('quality.view',       'Quality module visible',     'quality', 300),
  ('quality.qcentry',    'QC entry',                   'quality', 301),
  ('quality.pventry',    'Physical verification',      'quality', 302),
  ('quality.d2',         'D2 management',              'quality', 303),
  ('quality.finalgrade', 'Final grade',               'quality', 304),
  ('quality.h2',         'H2 ageing',                  'quality', 305),
  ('quality.qcinout',    'QC in/out',                  'quality', 306),
  ('quality.dataupdate', 'QC data update',             'quality', 307),
  ('quality.userdecision','QC user decision (SAP UD)', 'quality', 308),
  ('quality.reports',    'Quality reports',            'quality', 309),
  ('quality.admin',      'Quality masters admin',     'quality', 310),
  -- quality assurance
  ('qa.view',        'QA module visible',                'qa', 400),
  ('qa.tests',       'QA test entries (TRH/Temp/HTHA/WI/AAT/HWT/DF/splicing/short term)', 'qa', 401),
  ('qa.speccreation','Spec creation',                    'qa', 402),
  ('qa.complaint',   'Customer complaint',              'qa', 403),
  ('qa.barcode',     'Barcode / label printing',        'qa', 404),
  ('qa.reports',     'QA reports',                      'qa', 405),
  ('qa.admin',       'QA masters admin',                'qa', 406),
  -- finish goods + dispatch
  ('fg.view',            'FG module visible',       'fg', 500),
  ('fg.customerallocation','Customer allocation',  'fg', 501),
  ('fg.fiberallocation', 'FG fiber allocation',     'fg', 502),
  ('fg.tcgeneration',    'TC generation',           'fg', 503),
  ('fg.orderregister',   'Order register',          'fg', 504),
  ('fg.fiberrejection',  'FG fiber rejection',      'fg', 505),
  ('fg.packing',         'Packing list',            'fg', 506),
  ('fg.modula',          'Modula in/out',           'fg', 507),
  ('fg.dispatch',        'Dispatch',                'fg', 508),
  ('fg.reports',         'FG reports',             'fg', 509),
  ('fg.admin',           'FG masters admin',        'fg', 510),
  ('dispatch.checking',  'Dispatch checking',      'fg', 520),
  ('dispatch.fibermaking','Fiber making check',    'fg', 521),
  ('dispatch.boxscanning','Box scanning entry',    'fg', 522),
  -- orders
  ('order.view',    'Order & enquiry visible', 'order', 600),
  ('order.enquiry', 'Customer enquiry',         'order', 601),
  ('order.manage',  'Order create / update',    'order', 602),
  -- admin
  ('admin.view',          'Admin module visible',        'admin', 699),
  ('admin.users.view',    'View user management',        'admin', 700),
  ('admin.users.manage',  'Create / update users, assign roles & departments', 'admin', 701),
  ('admin.permissions.manage', 'Grant / revoke permissions', 'admin', 702),
  ('admin.masters',      'General masters admin',       'admin', 703),
  ('admin.reportbuilder','Report builder admin',        'admin', 704),
  ('admin.functionreports','Function reports admin',    'admin', 705),
  ('admin.fiberlock',    'Fiber lock / unlock',        'admin', 706),
  ('admin.mail',         'Mail settings admin',         'admin', 707),
  ('admin.traymanagement','Tray management',            'admin', 708),
  ('admin.qcdataupdate', 'QC data update admin',        'admin', 709),
  -- SAP-critical actions
  ('sap.ud.post',      'Post SAP inspection-lot Usage Decision', 'sap', 800),
  ('sap.reversal',     'Transaction reversal',                  'sap', 801),
  ('sap.stocktransfer','SAP stock transfer',                   'sap', 802),
  ('sap.entryservices','Entry services (increase stock, bobbin actions)', 'sap', 803),
  -- reports / misc
  ('dynamicreports.view',   'Dynamic reports visible',  'reports', 900),
  ('dynamicreports.manage', 'Build / publish dynamic reports', 'reports', 901),
  ('functionreports.view',  'Function reports visible', 'reports', 910),
  ('reports.export',        'Export reports',           'reports', 920),
  ('mail.view',             'Mail module visible',     'mail',    930),
  ('labels.print',          'Label printing',          'labels',  940)
ON CONFLICT (code) DO NOTHING;

-- 6b. Roles (mirror the roles the app uses)
INSERT INTO roles (name, is_admin) VALUES
  ('admin',           TRUE),
  ('supervisor',       FALSE),
  ('manager',          FALSE),
  ('user',             FALSE),
  ('operator',         FALSE),
  ('senior operator',  FALSE),
  ('qa engineer',      FALSE),
  ('qc inspector',     FALSE)
ON CONFLICT (name) DO NOTHING;
-- pick up any role value already present in users but missing above
INSERT INTO roles (name, is_admin)
SELECT DISTINCT u.role, (u.role = 'admin') FROM users u
ON CONFLICT (name) DO NOTHING;

-- 6c. PERMISSIVE SEED: every role gets every permission.
--     This deliberately keeps current behaviour (nothing is blocked yet).
INSERT INTO role_permissions (role_name, permission_id, granted_by)
SELECT r.name, p.id, 'migration-permissive-seed'
FROM roles r
CROSS JOIN permissions p
WHERE NOT EXISTS (
    SELECT 1 FROM role_permissions rp
    WHERE rp.role_name = r.name AND rp.permission_id = p.id
);

-- 6d. SAFETY TRIM: remove admin.* and sap.* from every non-admin role.
--     These are sensitive capabilities that must be explicitly granted.
--     The 'admin' role bypasses all checks in code anyway so removing
--     rows for it makes no difference, but we scope this to non-admin
--     roles to be precise.
DELETE FROM role_permissions rp
USING permissions p, roles r
WHERE rp.permission_id = p.id
  AND rp.role_name     = r.name
  AND r.is_admin       = FALSE
  AND p.module         IN ('admin', 'sap');

COMMIT;

-- ============================================================================
-- TABLE STRUCTURE SUMMARY (for reference)
--
-- permissions(id, code UNIQUE, description, module, sort_order, created_at)
-- roles(id, name UNIQUE, is_admin, created_at)
-- role_permissions(id, role_name -> roles.name, permission_id -> permissions.id,
--                  created_at, granted_by, UNIQUE(role_name, permission_id))
-- user_permissions(id, emp_id -> users.emp_id, permission_id -> permissions.id,
--                  granted, note, created_at, granted_by, UNIQUE(emp_id, permission_id))
-- users.data_scope ('global' | 'department' | 'self')  [default 'global']
-- users.token_version INT [default 1]
-- audit_log(id, emp_id, action, resource, entity_id, status, ip, user_agent,
--           details JSONB, created_at)  -- append-only
-- login_attempts(id, emp_id, ip, success, message, created_at)
-- ============================================================================
