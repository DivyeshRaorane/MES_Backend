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
 * rew (first-time rewinding) = rew_length / NULLIF(total_length, 0) * 100
 *   rew_length = SUM(fiber_length) from bobbin_entries where submit_date::date in range
 *                AND temp_grade = 'REW' AND the bobbin_no still exists in pt_entry
 *                (i.e. the bobbin is going for rewinding for the first time).
 *   rew_count  = COUNT of those bobbins.
 *   Same submit_date base / denominator as the yield and ptr.
 *
 * rew_all (overall rewinding) = rew_all_length / NULLIF(total_length, 0) * 100
 *   rew_all_length = SUM(fiber_length) from bobbin_entries where submit_date::date in range
 *                    AND temp_grade = 'REW' (every REW bobbin, no pt_entry condition).
 *   rew_all_count  = COUNT of those bobbins. Same submit_date base / denominator.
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
      COALESCE(SUM(be.fiber_length) FILTER (
        WHERE be.temp_grade = 'REW'
          AND EXISTS (SELECT 1 FROM pt_entry pe WHERE pe.bobbin_no = be.bobbin_no)
      ), 0)                                                                    AS rew_length,
      COUNT(*) FILTER (
        WHERE be.temp_grade = 'REW'
          AND EXISTS (SELECT 1 FROM pt_entry pe WHERE pe.bobbin_no = be.bobbin_no)
      )                                                                        AS rew_count,
      COALESCE(SUM(be.fiber_length) FILTER (WHERE be.temp_grade = 'REW'), 0)   AS rew_all_length,
      COUNT(*) FILTER (WHERE be.temp_grade = 'REW')                            AS rew_all_count,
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
  const rewLen   = Number(row.rew_length ?? 0);
  const rewCount = Number(row.rew_count ?? 0);
  const rewAllLen   = Number(row.rew_all_length ?? 0);
  const rewAllCount = Number(row.rew_all_count ?? 0);
  const yieldPct = total > 0 ? ((total - (fail + rewScrap)) / total) * 100 : 0;
  const ptrPct   = total > 0 ? (ptrPass / total) * 100 : 0;
  const rewPct   = total > 0 ? (rewLen / total) * 100 : 0;
  const rewAllPct = total > 0 ? (rewAllLen / total) * 100 : 0;

  return {
    total_length:     Math.round(total * 100) / 100,
    fail_length:      Math.round(fail * 100) / 100,
    rew_scrap_length: Math.round(rewScrap * 100) / 100,
    ptr_pass_length:  Math.round(ptrPass * 100) / 100,
    rew_length:       Math.round(rewLen * 100) / 100,
    rew_count:        rewCount,
    rew_all_length:   Math.round(rewAllLen * 100) / 100,
    rew_all_count:    rewAllCount,
    qc_yield:         Math.round(yieldPct * 100) / 100,
    ptr:              Math.round(ptrPct * 100) / 100,
    rew_pct:          Math.round(rewPct * 100) / 100,
    rew_all_pct:      Math.round(rewAllPct * 100) / 100,
  };
};
