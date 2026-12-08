import pool from "../../../db/postgres.js";

/**
 * Calls fn_pt_dashboard(p_date) — per-machine PT summary for a date:
 * total_pt, yield_4_2, yield_50_4, pt_break, pt_break_per_1000,
 * plus a Total row (pt_machine = 'Total').
 */
export const getPtSummaryS = async (date = null) => {
  const result = date
    ? await pool.query(`SELECT * FROM public.fn_pt_dashboard_new($1::date)`, [date])
    : await pool.query(`SELECT * FROM public.fn_pt_dashboard_new()`);

  return result.rows.map((r) => ({
    pt_machine:        r.pt_machine,
    total_pt:          Number(r.total_pt ?? 0),
    yield_4_2:         Number(r.yield_4_2 ?? 0),
    yield_50_4:        Number(r.yield_50_4 ?? 0),
    pt_break:          Number(r.pt_break ?? 0),
    pt_break_per_1000:  Number(r.pt_break_per_1000 ?? 0),
  }));
};
