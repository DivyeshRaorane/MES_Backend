import pool from "../../../db/postgres.js";

/**
 * QC WIP — bobbins waiting for QC (in bobbin_entries, not yet in qc_entry_temp).
 * - total_km : SUM(fiber_length) of pending bobbins
 * - bobbins : count of pending bobbins
 * - towers  : per-tower breakdown (km + bobbin count) for the same set
 */
export const getQcWipS = async () => {
  const [totalRes, towerRes] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS total_km
         FROM bobbin_entries be
        WHERE NOT EXISTS (
          SELECT 1 FROM qc_entry_temp q WHERE q.bobbin_no = be.bobbin_no
        )`
    ),
    pool.query(
      `SELECT be.tower_no,
              COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS km
         FROM bobbin_entries be
        WHERE NOT EXISTS (
          SELECT 1 FROM qc_entry_temp q WHERE q.bobbin_no = be.bobbin_no
        )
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
