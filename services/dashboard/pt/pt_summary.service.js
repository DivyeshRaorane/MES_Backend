import pool from "../../../db/postgres.js";

/**
 * Calls fn_pt_dashboard_new(p_from, p_to) — per-machine PT summary for a date
 * range (both default to CURRENT_DATE): total_pt, yield_4_2, yield_50_4,
 * pt_break, pt_break_per_1000, plus a Total row (pt_machine = 'Total').
 * Pass the same date twice for a single day, or a range for multi-day.
 */
export const getPtSummaryS = async (from = null, to = null) => {
  const result = (from && to)
    ? await pool.query(`SELECT * FROM public.fn_pt_dashboard_new($1::date, $2::date)`, [from, to])
    : await pool.query(`SELECT * FROM public.fn_pt_dashboard_new()`);

  return result.rows.map((r) => ({
    pt_machine:        r.pt_machine,
    total_pt:          Number(r.total_pt ?? 0),
    pt_scrap:          Number(r.pt_scrap ?? 0),
    yield_4_2:         Number(r.yield_4_2 ?? 0),
    yield_50_4:        Number(r.yield_50_4 ?? 0),
    pt_break:          Number(r.pt_break ?? 0),
    pt_break_per_1000:  Number(r.pt_break_per_1000 ?? 0),
    draw_scrap:        Number(r.draw_scrap ?? 0),
  }));
};
