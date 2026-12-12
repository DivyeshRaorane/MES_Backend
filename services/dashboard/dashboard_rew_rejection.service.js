import pool from '../../db/postgres.js';

/**
 * Calls fn_rew_reason_rejection(p_from, p_to).
 * Returns REW/FAIL rejection rows per tower_no / pt_machine_no / section /
 * main_reason. The frontend pivots these (e.g. Draw section: main_reason x tower).
 * Both dates default to CURRENT_DATE when not supplied.
 */
export const getRewRejectionS = async (from = null, to = null) => {
  const result = (from && to)
    ? await pool.query(`SELECT * FROM public.fn_rew_reason_rejection($1, $2)`, [from, to])
    : await pool.query(`SELECT * FROM public.fn_rew_reason_rejection()`);

  return result.rows.map(r => ({
    tower_no:      r.tower_no,
    pt_machine_no: r.pt_machine_no,
    section:       r.section,
    main_reason:   r.main_reason,
    rejection_km:  Number(r.rejection_km ?? 0),
    rew_km:        Number(r.rew_km ?? 0),
    fail_km:       Number(r.fail_km ?? 0),
    bobbin_count:  Number(r.bobbin_count ?? 0),
  }));
};
