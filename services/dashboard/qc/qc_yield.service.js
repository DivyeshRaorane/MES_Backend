import pool from "../../../db/postgres.js";

/**
 * QC Yield over a date range (both default to today).
 *
 * qc_yield = (total_length - (fail_length + rew_scrap_length))
 *            / NULLIF(total_length, 0) * 100
 *
 *   total_length     = SUM(fiber_length) from bobbin_entries   where submit_date::date in range
 *   fail_length      = SUM(fiber_length) from bobbin_entries   where submit_date::date in range AND final_grade = 'FAIL'
 *   rew_scrap_length = SUM(fiber_length) from rewinding_entry  where created_at::date  in range AND is_scrap = true
 *
 * ptr (Pass-Through Rate / first-time-right) = ptr_pass_length / NULLIF(total_length, 0) * 100
 *   ptr_pass_length  = SUM(fiber_length) from bobbin_entries where submit_date::date in range
 *                      AND temp_grade is NOT 'FAIL' and NOT 'REW' (nulls count as pass)
 *   i.e. fiber that was graded OK on the first pass (its temp grade was neither a
 *   fail nor a rewind), over the same submit_date base as the yield.
 *
 * Note: QC side filters on submit_date; rewinding scrap filters on created_at
 * (different date columns, by design). Yield is left as raw math (not clamped).
 */
export const getQcYieldS = async (from = null, to = null) => {
  // Always bind a date range; default both ends to today when no range is passed.
  const start = from || null;
  const end   = to   || null;
  const useRange = start && end;

  const sql = `
    SELECT
      COALESCE(SUM(be.fiber_length), 0)                                        AS total_length,
      COALESCE(SUM(be.fiber_length) FILTER (WHERE be.final_grade = 'FAIL'), 0) AS fail_length,
      COALESCE(SUM(be.fiber_length) FILTER (
        WHERE be.temp_grade IS DISTINCT FROM 'FAIL'
          AND be.temp_grade IS DISTINCT FROM 'REW'
      ), 0)                                                                    AS ptr_pass_length,
      COALESCE((
        SELECT SUM(re.fiber_length)
        FROM rewinding_entry re
        WHERE re.is_scrap = true
          AND re.created_at::date BETWEEN $1::date AND $2::date
      ), 0)                                                                    AS rew_scrap_length
    FROM bobbin_entries be
    WHERE be.submit_date::date BETWEEN $1::date AND $2::date
  `;

  const result = useRange
    ? await pool.query(sql, [start, end])
    : await pool.query(
        sql.replace(/\$1::date/g, "CURRENT_DATE").replace(/\$2::date/g, "CURRENT_DATE")
      );

  const row = result.rows[0] || {};
  const total    = Number(row.total_length ?? 0);
  const fail     = Number(row.fail_length ?? 0);
  const rewScrap = Number(row.rew_scrap_length ?? 0);
  const ptrPass  = Number(row.ptr_pass_length ?? 0);
  const yieldPct = total > 0 ? ((total - (fail + rewScrap)) / total) * 100 : 0;
  const ptrPct   = total > 0 ? (ptrPass / total) * 100 : 0;

  return {
    total_length:     Math.round(total * 100) / 100,
    fail_length:      Math.round(fail * 100) / 100,
    rew_scrap_length: Math.round(rewScrap * 100) / 100,
    ptr_pass_length:  Math.round(ptrPass * 100) / 100,
    qc_yield:         Math.round(yieldPct * 100) / 100,
    ptr:              Math.round(ptrPct * 100) / 100,
  };
};
