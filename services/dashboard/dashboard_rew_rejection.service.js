import pool from '../../db/postgres.js';

const mapRows = (rows) => rows.map(r => ({
  tower_no:      r.tower_no,
  pt_machine_no: r.pt_machine_no,
  section:       r.section,
  main_reason:   r.main_reason,
  sub_reason:    r.sub_reason,
  rejection_km:  Number(r.rejection_km ?? 0),
  bobbin_count:  Number(r.bobbin_count ?? 0),
}));

/**
 * REW-only rejection — calls fn_rew_rejection(p_from, p_to). Rows per
 * tower_no / pt_machine_no / section / main_reason; the frontend pivots them
 * (Draw by tower, PT by machine). Both dates default to CURRENT_DATE.
 */
export const getRewRejectionS = async (from = null, to = null) => {
  const result = (from && to)
    ? await pool.query(`SELECT * FROM public.fn_rew_rejection($1, $2)`, [from, to])
    : await pool.query(`SELECT * FROM public.fn_rew_rejection()`);
  return mapRows(result.rows);
};

/**
 * FAIL-only rejection — calls fn_fail_rejection(p_from, p_to). Same shape as
 * getRewRejectionS. Both dates default to CURRENT_DATE.
 */
export const getFailRejectionS = async (from = null, to = null) => {
  const result = (from && to)
    ? await pool.query(`SELECT * FROM public.fn_fail_rejection($1, $2)`, [from, to])
    : await pool.query(`SELECT * FROM public.fn_fail_rejection()`);
  return mapRows(result.rows);
};
