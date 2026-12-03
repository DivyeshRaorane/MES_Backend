import pool from "../../../db/postgres.js";

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

/**
 * Calls fn_pt_2hrs_dashboard(p_up_to_now, p_include_zero_machines).
 * Returns 2-hour slot rows per PT machine: PT length, entries, breaks.
 */
export const getPt2hrsDashboardS = async (
  up_to_now = true,
  include_zero_machines = true
) => {
  const result = await pool.query(
    `SELECT * FROM public.fn_pt_2hrs_dashboard($1::boolean, $2::boolean)`,
    [up_to_now, include_zero_machines]
  );

  return result.rows.map((r) => ({
    time_slot:      r.time_slot,
    slot_start_ist: r.slot_start_ist,
    slot_end_ist:   r.slot_end_ist,
    pt_machine:     r.pt_machine,
    total_pt_length: num(r.total_pt_length),
    entry_count:    Number(r.entry_count ?? 0),
    pt_break:       Number(r.pt_break ?? 0),
  }));
};
