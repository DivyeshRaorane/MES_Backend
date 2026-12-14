-- ============================================================================
-- PERMISSIONS USED IN CODE — complete catalog (INSERT-only, idempotent)
--
-- Every permission code that the Client actually references today (via
-- usePermission's can(...) or a `permission:` / `permission=` prop), plus the
-- backend-ready codes from the framework migration. Run this on any DB whose
-- `permissions` table is behind the code — ON CONFLICT (code) DO NOTHING means
-- only the MISSING codes are inserted; existing rows are left untouched.
--
--   psql -U postgres -d <your_db> -f permissions_used_in_code_catalog.sql
--
-- NOTE: the table is named `permissions` (plural) in this project. If your
-- table is named differently, change it in the INSERT below.
--
-- Rows marked  (* NEW *)  did not exist in any earlier seed file — they are
-- codes the code already uses but that were never seeded, plus the new
-- General Admin / MBend card leaves.
-- ============================================================================

BEGIN;

INSERT INTO permissions (code, description, module, sort_order) VALUES
  -- ── dashboard ─────────────────────────────────────────────────────────
  ('dashboard.view',                    'View dashboard',                             'dashboard', 10),
  ('process.view',                      'Process Report section visible (dashboard)', 'process',   980),  -- (* NEW *)

  -- ── draw ──────────────────────────────────────────────────────────────
  ('draw.view',                         'Draw module visible',                        'draw', 100),
  ('draw.acceptance',                   'Preform acceptance entry',                   'draw', 101),
  ('draw.handlejoining',                'Handle joining entry',                       'draw', 102),
  ('draw.allocation',                   'Preform allocation',                         'draw', 103),
  ('draw.spoolentry',                   'Draw spool entry',                           'draw', 104),
  ('draw.breakanalysis',                'Draw/PT break analysis',                     'draw', 105),
  ('draw.shiftplan',                    'Draw shift plan',                            'draw', 106),
  ('draw.timeloss',                     'Draw timeloss entry',                        'draw', 107),
  ('draw.shiftreport',                  'Draw shift report',                          'draw', 108),
  ('draw.reports',                      'Draw reports',                               'draw', 109),
  ('draw.admin',                        'Draw masters admin (section gate)',          'draw', 110),
  ('draw.admin.draw_user',              'Draw Admin · Draw Users card',               'draw', 111),
  ('draw.admin.draw_tower',             'Draw Admin · Draw Towers card',              'draw', 112),
  ('draw.admin.fiber_cut_indication',   'Draw Admin · Fiber Cut Indication card',     'draw', 113),
  ('draw.admin.fiber_cut_reason',       'Draw Admin · Fiber Cut Reasons card',        'draw', 114),
  ('draw.admin.winding_observation',    'Draw Admin · Winding Observations card',     'draw', 115),
  ('draw.admin.special_remark',         'Draw Admin · Draw Special Remark card',      'draw', 116),
  ('draw.admin.break_instruction',      'Draw Admin · Break Instruction card',        'draw', 117),  -- (* NEW *)

  -- ── proof testing ─────────────────────────────────────────────────────
  ('pt.view',                           'PT module visible',                          'pt', 200),
  ('pt.allocation',                     'PT allocation',                              'pt', 201),
  ('pt.entry',                          'PT entry',                                   'pt', 202),
  ('pt.rewcol',                         'REW/COL entry',                              'pt', 203),
  ('pt.reports',                        'PT reports',                                 'pt', 205),
  ('pt.admin',                          'PT masters admin (section gate)',            'pt', 206),
  ('pt.admin.pt_user',                  'PT Admin · PT Users card',                   'pt', 211),
  ('pt.admin.pt_machine',               'PT Admin · PT Machines card',                'pt', 212),
  ('pt.admin.rew_machine',              'PT Admin · Rewinding Machines card',         'pt', 213),
  ('pt.admin.color_machine',            'PT Admin · Color Machines card',             'pt', 214),

  -- ── quality ───────────────────────────────────────────────────────────
  ('quality.view',                      'Quality module visible',                     'quality', 300),
  ('quality.qcentry',                   'QC entry',                                   'quality', 301),
  ('quality.pventry',                   'Physical verification',                      'quality', 302),
  ('quality.d2',                        'D2 management',                              'quality', 303),
  ('quality.finalgrade',                'Final grade',                                'quality', 304),
  ('quality.h2',                        'H2 ageing',                                  'quality', 305),
  ('quality.qcinout',                   'QC in/out',                                  'quality', 306),
  ('quality.dataupdate',                'QC data update',                             'quality', 307),
  ('quality.reports',                   'Quality reports',                            'quality', 309),
  ('quality.admin',                     'Quality masters admin (section gate)',       'quality', 310),
  ('quality.admin.qc_user',             'Quality Admin · Quality Users card',         'quality', 311),
  ('quality.admin.d2_late_entry',       'Quality Admin · D2 Late Entry card',         'quality', 312),
  ('quality.admin.d2_chamber',          'Quality Admin · D2 Chambers card',           'quality', 313),
  ('quality.admin.h2_chamber',          'Quality Admin · H2 Chambers card',           'quality', 314),
  ('quality.admin.grade',               'Quality Admin · Grade Management card',      'quality', 315),
  ('quality.admin.rew_reason',          'Quality Admin · Rewinding Reasons card',     'quality', 316),
  ('quality.admin.mbend_spec',          'Quality Admin · MBend Spec card',            'quality', 317),  -- (* NEW *)

  -- ── quality assurance ─────────────────────────────────────────────────
  ('qa.view',                           'QA module visible',                          'qa', 400),
  ('qa.tests',                          'QA test entries',                            'qa', 401),
  ('qa.speccreation',                   'Spec creation',                              'qa', 402),
  ('qa.complaint',                      'Customer complaint',                         'qa', 403),
  ('qa.barcode',                        'Barcode / label printing',                   'qa', 404),
  ('qa.reports',                        'QA reports',                                 'qa', 405),
  ('qa.admin',                          'QA masters admin (section gate)',            'qa', 406),
  ('qa.admin.qa_user',                  'QA Admin · QA Users card',                   'qa', 407),

  -- ── finish goods ──────────────────────────────────────────────────────
  ('fg.view',                           'FG module visible',                          'fg', 500),
  ('fg.customerallocation',             'Customer allocation',                        'fg', 501),
  ('fg.tcgeneration',                   'TC generation',                              'fg', 503),
  ('fg.orderregister',                  'Order register',                             'fg', 504),
  ('fg.fiberrejection',                 'FG fiber rejection',                         'fg', 505),
  ('fg.dispatchscan',                   'Dispatch scan',                              'fg', 514),  -- (* NEW *)
  ('fg.packing',                        'Packing list',                               'fg', 506),
  ('fg.modula',                         'Modula in/out',                              'fg', 507),
  ('fg.dispatch',                       'Dispatch',                                   'fg', 508),
  ('fg.reports',                        'FG reports',                                 'fg', 509),
  ('fg.admin',                          'FG masters admin (section gate)',            'fg', 510),
  ('fg.admin.fg_user',                  'FG Admin · FG Users card',                   'fg', 511),
  ('fg.admin.tray_management',          'FG Admin · Tray Management card',            'fg', 512),
  ('fg.admin.jobcard_change',           'FG Admin · Job Card Change card',            'fg', 513),  -- (* NEW *)

  -- ── admin menu + General Admin cards ──────────────────────────────────
  ('admin.view',                        'See the Admin menu',                         'admin', 699),
  ('admin.users.manage',                'Create / update users, assign roles',        'admin', 701),
  ('admin.masters',                     'General Admin (section gate)',               'admin', 703),
  ('admin.reportbuilder',               'Report Builder admin',                       'admin', 704),
  ('admin.functionreports',             'Function Reports admin',                     'admin', 705),
  ('admin.fiberlock',                   'Fiber Lock / Unlock (sidebar section)',      'admin', 706),
  ('admin.masters.shift',               'General Admin · Shift Management card',      'admin', 710),  -- (* NEW *)
  ('admin.masters.department',          'General Admin · Departments card',           'admin', 711),  -- (* NEW *)
  ('admin.masters.customer',            'General Admin · Customer Master card',       'admin', 712),  -- (* NEW *)
  ('admin.masters.bobbin_color',        'General Admin · Bobbin Color card',          'admin', 713),  -- (* NEW *)
  ('admin.masters.material',            'General Admin · Material Master card',        'admin', 714),  -- (* NEW *)
  ('admin.masters.process_type',        'General Admin · Process Type card',          'admin', 715),  -- (* NEW *)
  ('admin.masters.order',               'General Admin · Order card',                  'admin', 716),  -- (* NEW *)
  ('admin.masters.preform_vendor',      'General Admin · Preform Vendor card',        'admin', 717),  -- (* NEW *)
  ('admin.masters.mes_config',          'General Admin · MES Config card',            'admin', 718),  -- (* NEW *)
  ('admin.masters.mail_config',         'General Admin · Mail Configuration card',    'admin', 719),  -- (* NEW *)
  ('admin.masters.stock_search',        'General Admin · Stock Search card',          'admin', 720),  -- (* NEW *)
  ('admin.masters.col_material',        'General Admin · Col Material Master card',    'admin', 721),  -- (* NEW *)
  ('admin.masters.fiber_color',         'General Admin · Fiber Color card',           'admin', 722),  -- (* NEW *)
  ('admin.masters.sap_log',             'General Admin · SAP Log card',               'admin', 723),  -- (* NEW *)
  ('admin.masters.entry_services',      'General Admin · Entry Services card',        'admin', 724),  -- (* NEW *)
  ('admin.masters.fiber_lock',          'General Admin · Fiber Lock / Unlock card',   'admin', 725),  -- (* NEW *)
  ('admin.masters.qc_data_update',      'General Admin · QC Data Update card',        'admin', 726),  -- (* NEW *)
  ('admin.masters.process_report_spec', 'General Admin · Process Report Spec card',   'admin', 727),  -- (* NEW *)
  ('admin.masters.production_report',   'General Admin · Production Report download',  'admin', 728),  -- (* NEW *)

  -- ── reports ───────────────────────────────────────────────────────────
  ('dynamicreports.view',               'Dynamic reports visible',                    'reports', 900)
ON CONFLICT (code) DO NOTHING;

COMMIT;

-- See what is now present / what you were missing:
--   SELECT module, code, description FROM permissions ORDER BY module, sort_order;
-- ============================================================================
