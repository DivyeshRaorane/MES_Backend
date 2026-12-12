import pool from "../../../db/postgres.js";

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

/**
 * Calls fn_pt_shift_dashboard(p_from, p_to) — per-machine PT length / entries /
 * breaks split by shift C / A / B over a date range (both default to today).
 */
export const getPtShiftS = async (from = null, to = null) => {
  const result = (from && to)
    ? await pool.query(`SELECT * FROM public.fn_pt_shift_dashboard($1::date, $2::date)`, [from, to])
    : await pool.query(`SELECT * FROM public.fn_pt_shift_dashboard()`);

  return result.rows.map((r) => ({
    pt_machine:      r.pt_machine,
    shift:           r.shift,
    total_pt_length: num(r.total_pt_length),
    entry_count:     Number(r.entry_count ?? 0),
    pt_break:        Number(r.pt_break ?? 0),
  }));
};
