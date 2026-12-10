import cron from "node-cron";
import pool from "../db/postgres.js";

/**
 * Summary Report Scheduler - runs daily at 23:59 IST.
 *
 * Snapshots the day's figures into the summary tables that the Draw_Prod and
 * PT_Prod sheets of the production report read from, plus the fiber WIP table:
 *   fn_insert_pt_summary_report   -> public.pt_summary_report
 *   fn_insert_draw_summary_report -> public.draw_summary_report
 *   fn_insert_fiber_wip           -> fiber WIP snapshot
 *
 * CURRENT_DATE is evaluated by Postgres, whose timezone is Asia/Calcutta, so at
 * 23:59 IST it resolves to the day that is closing.
 *
 * All functions upsert on their date (ON CONFLICT (day) DO UPDATE), so a retry
 * or a double run overwrites the row rather than duplicating it.
 *
 * Each function runs in its own try/catch: if one fails, the others still write
 * their snapshot and the failure is logged with the function name.
 *
 * Month plan:
 *   fn_insert_pt_summary_report(p_plan numeric DEFAULT 10000.000, p_date date)
 *   fn_insert_draw_summary_report(p_month_plan numeric DEFAULT 10000.000, p_date date)
 * The plan-type param comes FIRST in both, so named notation is used so that
 * p_date is set correctly. Before each run the plan is read from app_config
 * (keys below); when a key is missing, disabled, or not a number, the param is
 * omitted so the function falls back to its own 10000 default.
 */

// Schedule is configurable via SUMMARY_REPORT_SCHEDULE (default: 23:59 daily).
const SCHEDULE = process.env.SUMMARY_REPORT_SCHEDULE || "59 23 * * *";
const TIMEZONE = process.env.SUMMARY_REPORT_TIMEZONE || "Asia/Kolkata";

/**
 * Snapshot steps. For the two summary functions the plan-type param comes first
 * (p_plan / p_month_plan), so planParam names it and configKey names the
 * app_config row the plan is read from at run time. fn_insert_fiber_wip takes no
 * plan, so it declares neither.
 */
const SNAPSHOT_STEPS = [
  {
    name: "fn_insert_pt_summary_report",
    planParam: "p_plan",
    configKey: "pt_month_plan",
  },
  {
    name: "fn_insert_draw_summary_report",
    planParam: "p_month_plan",
    configKey: "draw_month_plan",
  },
  {
    name: "fn_insert_fiber_wip",
  },
];

/**
 * Reads a numeric month-plan from app_config. Disabled rows (disable = true) are
 * ignored. Returns null when the key is missing, disabled, or not a valid
 * number, so the caller omits the param and the SQL function's own default
 * (10000) applies.
 */
const getConfigNumber = async (config_key) => {
  const res = await pool.query(
    `SELECT config_value FROM app_config
     WHERE config_key = $1 AND COALESCE(disable, false) = false`,
    [config_key]
  );
  if (res.rows.length === 0) return null;
  const n = Number(String(res.rows[0].config_value).trim());
  return Number.isFinite(n) ? n : null;
};

export const runSummaryReportSnapshot = async () => {
  const results = [];

  for (const step of SNAPSHOT_STEPS) {
    try {
      let plan = null;
      if (step.configKey) {
        plan = await getConfigNumber(step.configKey);
      }

      if (step.planParam && plan !== null) {
        await pool.query(
          `SELECT public.${step.name}(${step.planParam} => $1, p_date => CURRENT_DATE)`,
          [plan]
        );
        console.log(`[Summary Report Scheduler] ${step.name} OK (${step.planParam}=${plan})`);
      } else {
        await pool.query(`SELECT public.${step.name}(p_date => CURRENT_DATE)`);
        const note = step.configKey ? " (plan=default)" : "";
        console.log(`[Summary Report Scheduler] ${step.name} OK${note}`);
      }

      results.push({ name: step.name, ok: true });
    } catch (error) {
      console.error(`[Summary Report Scheduler] ${step.name} FAILED: ${error.message}`);
      results.push({ name: step.name, ok: false, error: error.message });
    }
  }

  return results;
};

export const startSummaryReportSchedular = () => {
  cron.schedule(
    SCHEDULE,
    async () => {
      console.log("[Summary Report Scheduler] Running...");
      const results = await runSummaryReportSnapshot();
      const failed = results.filter((r) => !r.ok);
      console.log(
        `[Summary Report Scheduler] Done. ok=${results.length - failed.length} failed=${failed.length}`
      );
    },
    { timezone: TIMEZONE }
  );

  console.log(`[Summary Report Scheduler] Started (cron "${SCHEDULE}", ${TIMEZONE})`);
};
