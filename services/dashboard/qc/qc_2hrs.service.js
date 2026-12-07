import pool from "../../../db/postgres.js";

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

/**
 * Shift from the slot's start hour (IST, as stored by fn_qc_2hrs_dashboard):
 *   C = 23:00–07:00, A = 07:00–15:00, B = 15:00–23:00.
 * Decided here (not in the browser) so no JS Date / time-zone conversion is involved.
 */
const shiftOfHour = (h) => (h >= 23 || h < 7 ? "C" : h < 15 ? "A" : "B");

/**
 * Calls fn_qc_2hrs_dashboard(p_up_to_now).
 * Per 2-hour slot: OTDR / Spectral / CD-PMD count + fiber length (km), plus shift.
 * Slot times are returned as plain IST text (to_char in SQL) — never as JS Dates —
 * so the Node server's or browser's time zone cannot shift them.
 */
export const getQc2hrsDashboardS = async (up_to_now = true) => {
  const result = await pool.query(
    `SELECT f.time_slot,
            to_char(f.slot_start_ist, 'YYYY-MM-DD HH24:MI') AS slot_start_ist,
            to_char(f.slot_end_ist,   'YYYY-MM-DD HH24:MI') AS slot_end_ist,
            EXTRACT(HOUR FROM f.slot_start_ist)::int        AS slot_hour,
            f.otdr_count, f.otdr_fiber_length,
            f.spectral_count, f.spectral_fiber_length,
            f.cd_pmd_count, f.cd_pmd_fiber_length
       FROM public.fn_qc_2hrs_dashboard($1::boolean) f
      ORDER BY f.slot_start_ist`,
    [up_to_now]
  );

  return result.rows.map((r) => ({
    time_slot:             r.time_slot,
    slot_start_ist:        r.slot_start_ist,
    slot_end_ist:          r.slot_end_ist,
    shift:                 shiftOfHour(r.slot_hour),
    otdr_count:            num(r.otdr_count),
    otdr_km:               num(r.otdr_fiber_length),
    spectral_count:        num(r.spectral_count),
    spectral_km:           num(r.spectral_fiber_length),
    cd_pmd_count:          num(r.cd_pmd_count),
    cd_pmd_km:             num(r.cd_pmd_fiber_length),
  }));
};
