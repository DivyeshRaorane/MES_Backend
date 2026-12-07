import pool from "../../../db/postgres.js";

/**
 * PV WIP — bobbins in bobbin_entries waiting for the PV test:
 *   - not QC-out (is_qc_out = false; NULL treated as false)
 *   - is_pv = false (PV not yet done)
 *   - temp_grade is set (not null/blank) and is NOT 'REW' / 'FAIL'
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
        WHERE COALESCE(be.is_qc_out, false) = false
          AND be.is_pv = false
          AND NULLIF(TRIM(be.temp_grade), '') IS NOT NULL
          AND UPPER(TRIM(be.temp_grade)) NOT IN ('REW', 'FAIL')`
    ),
    pool.query(
      `SELECT be.tower_no,
              COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS km
         FROM bobbin_entries be
        WHERE COALESCE(be.is_qc_out, false) = false
          AND be.is_pv = false
          AND NULLIF(TRIM(be.temp_grade), '') IS NOT NULL
          AND UPPER(TRIM(be.temp_grade)) NOT IN ('REW', 'FAIL')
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
