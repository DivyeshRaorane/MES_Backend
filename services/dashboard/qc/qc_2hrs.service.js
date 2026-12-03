import pool from "../../../db/postgres.js";

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

/**
 * Calls fn_qc_2hrs_dashboard(p_up_to_now).
 * Per 2-hour slot: OTDR / Spectral / CD-PMD count + fiber length (km).
 */
export const getQc2hrsDashboardS = async (up_to_now = true) => {
  const result = await pool.query(
    `SELECT * FROM public.fn_qc_2hrs_dashboard($1::boolean)`,
    [up_to_now]
  );

  return result.rows.map((r) => ({
    time_slot:             r.time_slot,
    slot_start_ist:        r.slot_start_ist,
    slot_end_ist:          r.slot_end_ist,
    otdr_count:            num(r.otdr_count),
    otdr_km:               num(r.otdr_fiber_length),
    spectral_count:        num(r.spectral_count),
    spectral_km:           num(r.spectral_fiber_length),
    cd_pmd_count:          num(r.cd_pmd_count),
    cd_pmd_km:             num(r.cd_pmd_fiber_length),
  }));
};
