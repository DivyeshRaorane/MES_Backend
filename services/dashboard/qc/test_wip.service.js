import pool from "../../../db/postgres.js";

/**
 * Per-test WIP (OTDR / Spectral) — bobbins in bobbin_entries that are:
 *   - not QC-out (is_qc_out = false; NULL treated as false), AND
 *   - either not in qc_entry_temp, or in it with the test's date column null/blank.
 * (Written as "no qc_entry_temp row with that date" so duplicate temp rows can't double count.)
 * Returns { total_km, bobbins, towers: [{ tower_no, km, bobbins }] }.
 */
const TEST_DATE_COLUMNS = {
  otdr:     "otdr_test_date",
  spectral: "spectral_date",
};

export const getTestWipS = async (test) => {
  const col = TEST_DATE_COLUMNS[test];
  if (!col) throw new Error(`Unknown QC test: ${test}`);

  const pending = `
    COALESCE(be.is_qc_out, false) = false
    AND NOT EXISTS (
      SELECT 1 FROM qc_entry_temp q
       WHERE q.bobbin_no = be.bobbin_no
         AND NULLIF(btrim(q.${col}), '') IS NOT NULL
    )`;

  const [totalRes, towerRes] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS total_km
         FROM bobbin_entries be
        WHERE ${pending}`
    ),
    pool.query(
      `SELECT be.tower_no,
              COUNT(*)::bigint AS bobbins,
              COALESCE(SUM(be.fiber_length), 0)::numeric AS km
         FROM bobbin_entries be
        WHERE ${pending}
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
