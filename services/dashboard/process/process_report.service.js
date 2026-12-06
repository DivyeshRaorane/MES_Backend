import pool from "../../../db/postgres.js";

/**
 * Process Report - thin wrapper over the fn_*_process store functions
 * (see db/sql/process_report_functions.sql). All logic lives in the database.
 */

// Only these functions can be called (name is interpolated into SQL).
const FUNCTIONS = {
  overview: "fn_overview_process",
  preform: "fn_preform_process",
  spool: "fn_spool_process",
  bobbin: "fn_bobbin_process",
  grade: "fn_gradesummary_process",
  tower: "fn_tower_process",
  ptmachine: "fn_ptmachine_process",
  daywise: "fn_daywise_process",
  rewind: "fn_rewindtrace_process",
  coloring: "fn_coloringtrace_process",
  lengthmap: "fn_lengthmap_process",
  preformbar: "fn_preformbar_process",
  // Excel-only (large) functions
  exportbobbin: "fn_exportbobbin_process",
  exportspoolqc: "fn_exportspoolqc_process",
  exportflaw: "fn_exportflaw_process",
  exportbreak: "fn_exportbreak_process",
};

const blank = (v) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim());
const toDate = (v) => {
  const s = blank(v);
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};
const toInt = (v) => {
  const s = blank(v);
  return s !== null && /^\d+$/.test(s) ? Number(s) : null;
};


// pg returns numeric / bigint as strings and date as a local-midnight Date.
// Convert by column TYPE (not by value) so ids that look numeric stay strings.
const NUMERIC_OIDS = new Set([20, 21, 23, 700, 701, 1700]); // int8 int2 int4 float4 float8 numeric
const DATE_OID = 1082;
const pad = (n) => String(n).padStart(2, "0");

const normalizeRows = (result) => {
  const numCols = [];
  const dateCols = [];
  for (const f of result.fields) {
    if (NUMERIC_OIDS.has(f.dataTypeID)) numCols.push(f.name);
    else if (f.dataTypeID === DATE_OID) dateCols.push(f.name);
  }
  return result.rows.map((row) => {
    for (const c of numCols) if (row[c] !== null && row[c] !== undefined) row[c] = Number(row[c]);
    for (const c of dateCols) {
      const d = row[c];
      if (d instanceof Date) row[c] = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    return row;
  });
};

export const parseFilters = (q = {}) => ({
  from: toDate(q.from),
  to: toDate(q.to),
  preform_id: blank(q.preform_id),
  spool_id: blank(q.spool_id),
  bobbin_no: blank(q.bobbin_no),
  tower: blank(q.tower),
  pt_machine: toInt(q.pt_machine),
  mode: String(q.mode || "").toUpperCase() === "COHORT" ? "COHORT" : "ACTIVITY",
});

const hasAnyFilter = (f) =>
  !!(f.from || f.to || f.preform_id || f.spool_id || f.bobbin_no || f.tower || f.pt_machine !== null);

/** Bobbin level and length bars are only served for a selected preform / spool / bobbin (thousands of rows otherwise). */
export const bobbinScopeOk = (f) => !!(f.preform_id || f.spool_id || f.bobbin_no);

export const runProcessFunction = async (kind, f) => {
  const fn = FUNCTIONS[kind];
  if (!fn) throw new Error(`Unknown process report function: ${kind}`);

  const result = await pool.query(
    `SELECT * FROM public.${fn}($1::date, $2::date, $3::varchar, $4::varchar, $5::varchar, $6::varchar, $7::integer, $8::varchar)`,
    [f.from, f.to, f.preform_id, f.spool_id, f.bobbin_no, f.tower, f.pt_machine, f.mode]
  );
  return normalizeRows(result);
};

export const getProcessOptionsS = async () => {
  const [towers, machines] = await Promise.all([
    pool.query(`SELECT tower_no FROM public.draw_tower ORDER BY tower_no`),
    pool.query(`SELECT pt_machine_no FROM public.pt_machine ORDER BY pt_machine_no`),
  ]);
  return {
    towers: towers.rows.map((r) => String(r.tower_no)),
    pt_machines: machines.rows.map((r) => Number(r.pt_machine_no)),
  };
};

export { hasAnyFilter };

/** QC column names of qc_entry_temp in table order (used to order the Excel QC columns). */
export const getQcColumnOrderS = async () => {
  const r = await pool.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'qc_entry_temp'
      ORDER BY ordinal_position`
  );
  return r.rows.map((x) => x.column_name);
};
