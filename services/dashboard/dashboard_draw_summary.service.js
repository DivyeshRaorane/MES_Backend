import pool from '../../db/postgres.js';

/**
 * Calls the fn_real_time_dashboard(p_from, p_to) stored function.
 * Both dates default to CURRENT_DATE (today) when not supplied; pass the same
 * date twice for a single day, or a range for a multi-day view.
 * Returns tower rows + Total row exactly as the function defines.
 */
export const getDrawSummaryS = async (from = null, to = null) => {
  const result = (from && to)
    ? await pool.query(`SELECT * FROM public.fn_real_time_dashboard($1, $2)`, [from, to])
    : await pool.query(`SELECT * FROM public.fn_real_time_dashboard()`);

  return result.rows.map(r => ({
    tower_no:               r.tower_no,
    draw_length:            Number(r.draw_length    ?? 0),
    draw_rejection:         Number(r.draw_rejection ?? 0),
    draw_yield:             Number(r.draw_yield     ?? 0),
    draw_rejection_per_100: Number(r.draw_rejection_per_100 ?? 0),
    bfd:                    Number(r.bfd            ?? 0),
    bfd_per_1000:           Number(r.bfd_per_1000   ?? 0),
    airline:                Number(r.airline        ?? 0),
    airline_per_1000:       Number(r.airline_per_1000 ?? 0),
    lumps:                  Number(r.lumps          ?? 0),
    lumps_per_1000:         Number(r.lumps_per_1000 ?? 0),
    cd2:                    Number(r.cd2            ?? 0),
    cd2_per_1000:           Number(r.cd2_per_1000   ?? 0),
    other:                  Number(r.other          ?? 0),
    other_per_1000:         Number(r.other_per_1000 ?? 0),
    draw_brk:               Number(r.draw_brk       ?? 0),
    draw_brk_per_10000:     Number(r.draw_brk_per_10000 ?? 0),
  }));
};
