-- ============================================================
-- Dispatch Scan — shared draft list
-- ------------------------------------------------------------
-- Backs the Dispatch Scan screen (/fg/dispatchscan). Every bobbin
-- scanned (or bulk-imported) is auto-saved here so the list survives
-- page navigation / refresh. The list is GLOBAL (not per-user):
-- anyone with access to the screen sees every bobbin that has been
-- scanned and not yet removed, in scan sequence (ORDER BY id).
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
    bobbin_no   TEXT        NOT NULL UNIQUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dispatch_scan_draft_created
    ON dispatch_scan_draft (created_at);
