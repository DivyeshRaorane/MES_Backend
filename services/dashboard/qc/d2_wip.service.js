import pool from "../../../db/postgres.js";

/**
 * D2 WIP — two views:
 * 1. Waiting for D2: bobbin_entries where is_qc_out = false (NULL = false), is_pv = true,
 *    is_d2 = false, d2_issue = false (not yet issued to a chamber, so no double count with view 2)
 *    and temp_grade not 'REW' / 'FAIL' (total km + bobbin count + per-tower breakdown).
 * 2. Inside D2 chambers: d2_issue rows with d2_end_date IS NULL, grouped by
 *    chamber (bobbin count + km, joined back to bobbin_entries).
 */
export const getD2WipS = async () => {
  const [waitRes, waitTowerRes, chamberRes] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS total_km
         FROM bobbin_entries be
        WHERE COALESCE(be.is_qc_out, false) = false
          AND be.is_pv = true
          AND be.is_d2 = false
          AND COALESCE(be.d2_issue, false) = false
          AND COALESCE(UPPER(TRIM(be.temp_grade)), '') NOT IN ('REW', 'FAIL')`
    ),
    pool.query(
      `SELECT be.tower_no,
              COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS km
         FROM bobbin_entries be
        WHERE COALESCE(be.is_qc_out, false) = false
          AND be.is_pv = true
          AND be.is_d2 = false
          AND COALESCE(be.d2_issue, false) = false
          AND COALESCE(UPPER(TRIM(be.temp_grade)), '') NOT IN ('REW', 'FAIL')
        GROUP BY be.tower_no
        ORDER BY km DESC`
    ),
    pool.query(
      `SELECT i.chamber,
              COUNT(i.bobbin_no)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS km
         FROM d2_issue i
         LEFT JOIN bobbin_entries be ON be.bobbin_no = i.bobbin_no
        WHERE i.d2_end_date IS NULL
        GROUP BY i.chamber
        ORDER BY i.chamber`
    ),
  ]);

  const t = waitRes.rows[0] ?? {};

  return {
    total_km:  Number(t.total_km ?? 0),
    bobbins:   Number(t.bobbins ?? 0),
    towers:    waitTowerRes.rows.map((r) => ({
      tower_no: r.tower_no,
      km:       Number(r.km ?? 0),
      bobbins:  Number(r.bobbins ?? 0),
    })),
    chambers:  chamberRes.rows.map((r) => ({
      chamber:   r.chamber,
      bobbins:   Number(r.bobbins ?? 0),
      km:        Number(r.km ?? 0),
    })),
  };
};
