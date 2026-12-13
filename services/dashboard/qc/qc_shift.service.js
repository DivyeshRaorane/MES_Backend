import pool from "../../../db/postgres.js";

/**
 * Calls fn_qc_shift_dashboard(p_from, p_to) — QC test counts split by shift
 * C / A / B over a date range (both default to today). One row per shift with
 * OTDR / Spectral / Mbend / Cable cut-off / PV counts.
 */
export const getQcShiftS = async (from = null, to = null) => {
  const result = (from && to)
    ? await pool.query(`SELECT * FROM public.fn_qc_shift_dashboard($1::date, $2::date)`, [from, to])
    : await pool.query(`SELECT * FROM public.fn_qc_shift_dashboard()`);

  return result.rows.map((r) => ({
    shift:              r.shift,
    otdr_count:         Number(r.otdr_count ?? 0),
    spectral_count:     Number(r.spectral_count ?? 0),
    mbend_count:        Number(r.mbend_count ?? 0),
    cable_cutoff_count: Number(r.cable_cutoff_count ?? 0),
    pv_count:           Number(r.pv_count ?? 0),
  }));
};
