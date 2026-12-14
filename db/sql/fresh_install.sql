-- ============================================================================
-- MES PORTAL — PERMISSIONS FRAMEWORK  FRESH INSTALL
-- Run this ONCE on any new database after the main application schema
-- (tables: users, departments, user_departments) already exists.
--
-- Safe to re-run:  every statement uses IF NOT EXISTS / ON CONFLICT DO NOTHING
-- ============================================================================

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. WIDEN THE ROLE CONSTRAINT ON users
--    Original only allowed: admin | supervisor | user
--    New app uses more role names — widen it before inserting roles.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role = ANY (ARRAY[
        'admin',
        'supervisor',
        'manager',
        'user',
        'operator',
        'senior operator',
        'qa engineer',
        'qc inspector'
    ]));

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. NEW COLUMNS ON users  (skipped if column already exists)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS data_scope    VARCHAR(20) NOT NULL DEFAULT 'global'
        CHECK (data_scope IN ('global','department','self'));

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. PERMISSIONS CATALOG
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS permissions (
    id          SERIAL PRIMARY KEY,
    code        VARCHAR(100) NOT NULL UNIQUE,
    description VARCHAR(255),
    module      VARCHAR(50)  NOT NULL,
    sort_order  INT          DEFAULT 0,
    created_at  TIMESTAMPTZ  DEFAULT now()
);

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. ROLES TABLE
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS roles (
    id         SERIAL PRIMARY KEY,
    name       VARCHAR(50) NOT NULL UNIQUE,
    is_admin   BOOLEAN     DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. ROLE → PERMISSION GRANTS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS role_permissions (
    id            SERIAL PRIMARY KEY,
    role_name     VARCHAR(50) NOT NULL REFERENCES roles(name)       ON DELETE CASCADE,
    permission_id INT         NOT NULL REFERENCES permissions(id)   ON DELETE CASCADE,
    granted_by    VARCHAR(50),
    created_at    TIMESTAMPTZ DEFAULT now(),
    UNIQUE (role_name, permission_id)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. PER-USER PERMISSION OVERRIDES
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_permissions (
    id            SERIAL PRIMARY KEY,
    emp_id        VARCHAR(50) NOT NULL REFERENCES users(emp_id)     ON DELETE CASCADE,
    permission_id INT         NOT NULL REFERENCES permissions(id)   ON DELETE CASCADE,
    granted       BOOLEAN     NOT NULL DEFAULT TRUE,
    note          VARCHAR(255),
    granted_by    VARCHAR(50),
    created_at    TIMESTAMPTZ DEFAULT now(),
    UNIQUE (emp_id, permission_id)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. AUDIT LOG  (append-only — never UPDATE or DELETE rows here)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
    id         BIGSERIAL PRIMARY KEY,
    emp_id     VARCHAR(50),
    action     VARCHAR(100) NOT NULL,
    resource   VARCHAR(100),
    entity_id  VARCHAR(100),
    status     INT,
    ip         VARCHAR(45),
    user_agent VARCHAR(255),
    details    JSONB,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_emp  ON audit_log (emp_id,   created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_res  ON audit_log (resource, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_time ON audit_log (created_at DESC);

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. LOGIN ATTEMPTS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS login_attempts (
    id         BIGSERIAL PRIMARY KEY,
    emp_id     VARCHAR(50),
    ip         VARCHAR(45),
    success    BOOLEAN     NOT NULL,
    message    VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_login_emp ON login_attempts (emp_id,   created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_ip  ON login_attempts (ip,       created_at DESC);

-- ============================================================================
-- SEED DATA
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. PERMISSION CATALOG  (~70 codes)
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO permissions (code, description, module, sort_order) VALUES

  -- Dashboard
  ('dashboard.view',             'View dashboard',                           'dashboard',  10),
  ('dashboard.view_all',         'See plant-wide dashboard data',            'dashboard',  11),
  ('dashboard.view_department',  'See only own-department dashboard',        'dashboard',  12),

  -- Draw Management
  ('draw.view',          'Draw module visible',         'draw', 100),
  ('draw.acceptance',    'Preform acceptance entry',    'draw', 101),
  ('draw.handlejoining', 'Handle joining entry',        'draw', 102),
  ('draw.allocation',    'Preform allocation',          'draw', 103),
  ('draw.spoolentry',    'Draw spool entry',            'draw', 104),
  ('draw.breakanalysis', 'Draw/PT break analysis',      'draw', 105),
  ('draw.shiftplan',     'Draw shift plan',             'draw', 106),
  ('draw.timeloss',      'Draw timeloss entry',         'draw', 107),
  ('draw.shiftreport',   'Draw shift report',           'draw', 108),
  ('draw.reports',       'Draw reports',                'draw', 109),
  ('draw.admin',         'Draw masters admin',          'draw', 110),

  -- Proof Testing
  ('pt.view',          'PT module visible',   'pt', 200),
  ('pt.allocation',    'PT allocation',       'pt', 201),
  ('pt.entry',         'PT entry',            'pt', 202),
  ('pt.rewcol',        'REW/COL entry',       'pt', 203),
  ('pt.breakanalysis', 'PT break analysis',   'pt', 204),
  ('pt.reports',       'PT reports',          'pt', 205),
  ('pt.admin',         'PT masters admin',    'pt', 206),

  -- Quality Control
  ('quality.view',         'Quality module visible',      'quality', 300),
  ('quality.qcentry',      'QC entry',                    'quality', 301),
  ('quality.pventry',      'Physical verification',       'quality', 302),
  ('quality.d2',           'D2 management',               'quality', 303),
  ('quality.finalgrade',   'Final grade',                 'quality', 304),
  ('quality.h2',           'H2 ageing',                   'quality', 305),
  ('quality.qcinout',      'QC in/out',                   'quality', 306),
  ('quality.dataupdate',   'QC data update',              'quality', 307),
  ('quality.userdecision', 'QC user decision (SAP UD)',   'quality', 308),
  ('quality.reports',      'Quality reports',             'quality', 309),
  ('quality.admin',        'Quality masters admin',       'quality', 310),

  -- Quality Assurance
  ('qa.view',         'QA module visible',                                              'qa', 400),
  ('qa.tests',        'QA test entries (TRH/Temp/HTHA/WI/AAT/HWT/DF/splicing/short term)', 'qa', 401),
  ('qa.speccreation', 'Spec creation',                                                  'qa', 402),
  ('qa.complaint',    'Customer complaint',                                             'qa', 403),
  ('qa.barcode',      'Barcode / label printing',                                       'qa', 404),
  ('qa.reports',      'QA reports',                                                     'qa', 405),
  ('qa.admin',        'QA masters admin',                                               'qa', 406),

  -- Finish Goods + Dispatch
  ('fg.view',               'FG module visible',       'fg', 500),
  ('fg.customerallocation', 'Customer allocation',     'fg', 501),
  ('fg.fiberallocation',    'FG fiber allocation',     'fg', 502),
  ('fg.tcgeneration',       'TC generation',           'fg', 503),
  ('fg.orderregister',      'Order register',          'fg', 504),
  ('fg.fiberrejection',     'FG fiber rejection',      'fg', 505),
  ('fg.dispatchscan',       'Dispatch scan',           'fg', 514),
  ('fg.packing',            'Packing list',            'fg', 506),
  ('fg.modula',             'Modula in/out',           'fg', 507),
  ('fg.dispatch',           'Dispatch',                'fg', 508),
  ('fg.reports',            'FG reports',              'fg', 509),
  ('fg.admin',              'FG masters admin',        'fg', 510),
  ('dispatch.checking',     'Dispatch checking',       'fg', 520),
  ('dispatch.fibermaking',  'Fiber making check',      'fg', 521),
  ('dispatch.boxscanning',  'Box scanning entry',      'fg', 522),

  -- Orders
  ('order.view',    'Order & enquiry visible',  'order', 600),
  ('order.enquiry', 'Customer enquiry',          'order', 601),
  ('order.manage',  'Order create / update',     'order', 602),

  -- Admin  (only role=admin can access these — hard-gated in sidebar + backend)
  ('admin.view',               'Admin module visible',                              'admin', 699),
  ('admin.users.view',         'View user management',                              'admin', 700),
  ('admin.users.manage',       'Create / update users, assign roles & departments', 'admin', 701),
  ('admin.permissions.manage', 'Grant / revoke permissions',                        'admin', 702),
  ('admin.masters',            'General masters admin',                             'admin', 703),
  ('admin.reportbuilder',      'Report builder admin',                              'admin', 704),
  ('admin.functionreports',    'Function reports admin',                            'admin', 705),
  ('admin.fiberlock',          'Fiber lock / unlock',                               'admin', 706),
  ('admin.mail',               'Mail settings admin',                               'admin', 707),
  ('admin.traymanagement',     'Tray management',                                   'admin', 708),
  ('admin.qcdataupdate',       'QC data update admin',                              'admin', 709),

  -- SAP-critical  (must be explicitly granted — removed from non-admin roles below)
  ('sap.ud.post',       'Post SAP inspection-lot Usage Decision',           'sap', 800),
  ('sap.reversal',      'Transaction reversal',                             'sap', 801),
  ('sap.stocktransfer', 'SAP stock transfer',                               'sap', 802),
  ('sap.entryservices', 'Entry services (increase stock, bobbin actions)',  'sap', 803),

  -- Reports / Misc
  ('dynamicreports.view',   'Dynamic reports visible',         'reports', 900),
  ('dynamicreports.manage', 'Build / publish dynamic reports', 'reports', 901),
  ('functionreports.view',  'Function reports visible',        'reports', 910),
  ('reports.export',        'Export reports',                  'reports', 920),
  ('mail.view',             'Mail module visible',             'mail',    930),
  ('labels.print',          'Label printing',                  'labels',  940)

ON CONFLICT (code) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. ROLES
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO roles (name, is_admin) VALUES
    ('admin',           TRUE),
    ('supervisor',      FALSE),
    ('manager',         FALSE),
    ('user',            FALSE),
    ('operator',        FALSE),
    ('senior operator', FALSE),
    ('qa engineer',     FALSE),
    ('qc inspector',    FALSE)
ON CONFLICT (name) DO NOTHING;

-- Pick up any role value already in users that is not listed above
INSERT INTO roles (name, is_admin)
    SELECT DISTINCT role, (role = 'admin')
    FROM users
ON CONFLICT (name) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────────────
-- 11. ROLE → PERMISSION GRANTS
--     Every non-admin role gets every permission EXCEPT admin.* and sap.*
--     Admin bypasses all checks in code so its rows are optional, but
--     we insert them anyway so the Role Manager UI shows a complete list.
-- ─────────────────────────────────────────────────────────────────────────────

-- admin role  →  all permissions
INSERT INTO role_permissions (role_name, permission_id, granted_by)
    SELECT 'admin', p.id, 'fresh-install'
    FROM permissions p
ON CONFLICT (role_name, permission_id) DO NOTHING;

-- non-admin roles  →  all permissions EXCEPT admin.* and sap.*
INSERT INTO role_permissions (role_name, permission_id, granted_by)
    SELECT r.name, p.id, 'fresh-install'
    FROM roles r
    CROSS JOIN permissions p
    WHERE r.is_admin  = FALSE
      AND p.module NOT IN ('admin', 'sap')
ON CONFLICT (role_name, permission_id) DO NOTHING;

COMMIT;

-- ============================================================================
-- VERIFICATION  (run these SELECT queries after the script to confirm)
-- ============================================================================
--
-- Check tables created:
--   SELECT table_name FROM information_schema.tables
--   WHERE table_schema = 'public'
--     AND table_name IN ('permissions','roles','role_permissions',
--                        'user_permissions','audit_log','login_attempts');
--
-- Check permission count (should be ~70):
--   SELECT COUNT(*) FROM permissions;
--
-- Check roles:
--   SELECT name, is_admin FROM roles ORDER BY name;
--
-- Check role bundle counts:
--   SELECT role_name, COUNT(*) AS permission_count
--   FROM role_permissions GROUP BY role_name ORDER BY role_name;
--
-- Confirm admin.* and sap.* only exist for admin role:
--   SELECT rp.role_name, p.code
--   FROM role_permissions rp
--   JOIN permissions p ON p.id = rp.permission_id
--   WHERE p.module IN ('admin','sap')
--   ORDER BY rp.role_name, p.code;
--
-- Check new columns on users:
--   SELECT emp_id, role, data_scope, token_version FROM users LIMIT 5;
-- ============================================================================
