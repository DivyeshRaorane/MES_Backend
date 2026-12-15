import pool from "../../../db/postgres.js";

/**
 * Average OTDR attenuation parameters (1310 / 1550 / 1625 / 1383) from qc_entry_temp,
 * filtered by otdr_test_date. That column is a varchar like "11/19/2026 4:15:39 AM"
 * (MM/DD/YYYY ...), so we take the date part and to_date it. A regex-guarded CASE
 * keeps to_date from erroring on malformed rows and also drops null/empty values.
 * Both dates default to today.
 */
export const getQcOtdrAvgS = async (from = null, to = null) => {
  const validDate = `
    CASE WHEN otdr_test_date ~ '^[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}'
         THEN to_date(split_part(otdr_test_date, ' ', 1), 'MM/DD/YYYY')
         ELSE NULL END`;

  const dateFilter = (from && to)
    ? `${validDate} BETWEEN $1::date AND $2::date`
    : `${validDate} = CURRENT_DATE`;

  const sql = `
    SELECT
      ROUND(AVG(avg_lsa_atn_1310)::numeric, 3) AS avg_1310,
      ROUND(AVG(avg_lsa_atn_1550)::numeric, 3) AS avg_1550,
      ROUND(AVG(avg_lsa_atn_1625)::numeric, 3) AS avg_1625,
      ROUND(AVG(avg_lsa_atn_1383)::numeric, 3) AS avg_1383,
      ROUND(AVG(cut_off_top)::numeric, 3)               AS avg_cut_off_top,
      ROUND(AVG(mfd_1310_top)::numeric, 3)              AS avg_mfd_1310_top,
      ROUND(AVG(clad_dia_top)::numeric, 3)              AS avg_clad_dia_top,
      ROUND(AVG(secondary_coating_dia_top)::numeric, 3) AS avg_secondary_coating_dia_top,
      ROUND(AVG(fiber_curl_top)::numeric, 3)            AS avg_fiber_curl_top,
      COUNT(*) AS entry_count
    FROM qc_entry_temp
    WHERE otdr_test_date IS NOT NULL
      AND otdr_test_date <> ''
      AND ${dateFilter}
  `;

  const result = (from && to) ? await pool.query(sql, [from, to]) : await pool.query(sql);
  const r = result.rows[0] || {};
  const num = (v) => (v == null ? null : Number(v));

  return {
    avg_1310:    num(r.avg_1310),
    avg_1550:    num(r.avg_1550),
    avg_1625:    num(r.avg_1625),
    avg_1383:    num(r.avg_1383),
    avg_cut_off_top:               num(r.avg_cut_off_top),
    avg_mfd_1310_top:              num(r.avg_mfd_1310_top),
    avg_clad_dia_top:              num(r.avg_clad_dia_top),
    avg_secondary_coating_dia_top: num(r.avg_secondary_coating_dia_top),
    avg_fiber_curl_top:            num(r.avg_fiber_curl_top),
    entry_count: Number(r.entry_count ?? 0),
  };
};
