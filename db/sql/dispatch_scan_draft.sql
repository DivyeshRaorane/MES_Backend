-- ============================================================
-- Dispatch Scan — shared draft list
-- ------------------------------------------------------------
-- Backs the Dispatch Scan screen (/fg/dispatchscan). Every bobbin
-- scanned (or bulk-imported) is auto-saved here so the list survives
-- page navigation / refresh. The list is PER-USER: each operator sees
-- only the bobbins they scanned, in scan sequence (ORDER BY id), scoped
-- by scanned_by (their emp_id from the auth token). This screen is
-- view-only (no dispatch), so the same bobbin may appear in more than
-- one operator's list.
--
--   * POST  /api/fg/dispatch-scan/draft          -> insert (ON CONFLICT DO NOTHING)
--   * GET   /api/fg/dispatch-scan/draft          -> all bobbins, ORDER BY id
--   * DELETE /api/fg/dispatch-scan/draft/:bobbin_no -> remove one
--   * DELETE /api/fg/dispatch-scan/draft         -> clear all (Clear button)
--
-- MUST be applied to the DB (psql -f db/sql/dispatch_scan_draft.sql)
-- before the Dispatch Scan draft endpoints will work.
-- ============================================================

CREATE TABLE IF NOT EXISTS dispatch_scan_draft (
    id          SERIAL PRIMARY KEY,
    bobbin_no   TEXT        NOT NULL,
    scanned_by  VARCHAR(50) NOT NULL,                 -- operator emp_id (per-user list)
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (bobbin_no, scanned_by)
);

CREATE INDEX IF NOT EXISTS idx_dispatch_scan_draft_created
    ON dispatch_scan_draft (created_at);
CREATE INDEX IF NOT EXISTS idx_dispatch_scan_draft_user
    ON dispatch_scan_draft (scanned_by);
