import pool from "../../../db/postgres.js";

/**
 * QC Yield over a submit_date range (both default to today).
 *
 * qc_yield = (SUM(fiber_length) - SUM(fiber_length) FILTER final_grade='FAIL'))
 *            / NULLIF(SUM(fiber_length), 0) * 100
 * from bobbin_entries where submit_date::date is in range.
 */
export const getQcYieldS = async (from = null, to = null) => {
  const sql = `
    SELECT
      COALESCE(SUM(fiber_length), 0)                                      AS total_length,
      COALESCE(SUM(fiber_length) FILTER (WHERE final_grade = 'FAIL'), 0)  AS fail_length
    FROM bobbin_entries
    WHERE submit_date::date BETWEEN $1::date AND $2::date
  `;

  const result = (from && to)
    ? await pool.query(sql, [from, to])
    : await pool.query(sql.replace(
        "submit_date::date BETWEEN $1::date AND $2::date",
        "submit_date::date = CURRENT_DATE"
      ));

  const row = result.rows[0] || {};
  const total = Number(row.total_length ?? 0);
  const fail  = Number(row.fail_length ?? 0);
  const yieldPct = total > 0 ? ((total - fail) / total) * 100 : 0;

  return {
    total_length: Math.round(total * 100) / 100,
    fail_length:  Math.round(fail * 100) / 100,
    qc_yield:     Math.round(yieldPct * 100) / 100,
  };
};
