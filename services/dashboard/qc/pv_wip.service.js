import pool from "../../../db/postgres.js";

/**
 * PV WIP — bobbins waiting for the PV test:
 *   - present in qc_entry_temp (QC in progress/done)
 *   - final_grade is NOT 'REW' and NOT 'FAIL' (null allowed)
 *   - is_pv = false in bobbin_entries (PV not yet done)
 * - total_km : SUM(fiber_length)
 * - bobbins  : count
 * - towers   : per-tower breakdown
 */
export const getPvWipS = async () => {
  const [totalRes, towerRes] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS total_km
         FROM bobbin_entries be
        WHERE EXISTS (
                SELECT 1 FROM qc_entry_temp q WHERE q.bobbin_no = be.bobbin_no
              )
          AND COALESCE(UPPER(TRIM(be.final_grade)), '') NOT IN ('REW', 'FAIL')
          AND be.is_pv = false`
    ),
    pool.query(
      `SELECT be.tower_no,
              COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS km
         FROM bobbin_entries be
        WHERE EXISTS (
                SELECT 1 FROM qc_entry_temp q WHERE q.bobbin_no = be.bobbin_no
              )
          AND COALESCE(UPPER(TRIM(be.final_grade)), '') NOT IN ('REW', 'FAIL')
          AND be.is_pv = false
        GROUP BY be.tower_no
        ORDER BY km DESC`
    ),
  ]);

  const t = totalRes.rows[0] ?? {};

  return {
    total_km:  Number(t.total_km ?? 0),
    bobbins:   Number(t.bobbins ?? 0),
    towers:    towerRes.rows.map((r) => ({
      tower_no: r.tower_no,
      km:       Number(r.km ?? 0),
      bobbins:  Number(r.bobbins ?? 0),
    })),
  };
};
