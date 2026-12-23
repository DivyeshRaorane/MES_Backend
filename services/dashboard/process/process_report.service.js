import pool from "../../../db/postgres.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_DAYS = 92;

const num = (v) => (v === null || v === undefined ? null : Number(v));
const ymd = (d) => {
  if (!d) return null;
  if (typeof d === "string") return d.slice(0, 10);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Validate ?from=&to= (both required, From <= To, at most MAX_DAYS). Returns { from, to } or throws. */
export const parseRange = (q) => {
  const from = String(q.from || "").trim();
  const to = String(q.to || "").trim();
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw bad("From and To dates are required (YYYY-MM-DD)");
  if (from > to) throw bad("From date is after To date");
  const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  if (days > MAX_DAYS) throw bad(`Date range is too long (max ${MAX_DAYS} days)`);
  return { from, to };
};

/** QC parameter columns of qc_entry (numeric ones, in table order) — used for column order in UI / Excel. */
export const getQcColumns = async () => {
  const r = await pool.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'qc_entry'
        AND data_type IN ('numeric','integer','double precision','real','bigint','smallint')
      ORDER BY ordinal_position`
  );
  return r.rows.map((x) => x.column_name);
};

/**
 * Active colouring thresholds, as a map { column_name: { min_1, min_2, max_1, max_2 } }.
 * Only active rows that have at least one threshold are returned, so the report
 * payload carries nothing for parameters that are not being coloured.
 * Missing table (not migrated yet) is treated as "no specs" so the report still loads.
 */
const getActiveSpecMap = async () => {
  try {
    const r = await pool.query(
      `SELECT column_name, min_1, min_2, max_1, max_2
         FROM public.process_report_spec
        WHERE is_active = true
          AND (min_1 IS NOT NULL OR min_2 IS NOT NULL OR max_1 IS NOT NULL OR max_2 IS NOT NULL)`
    );
    const map = {};
    for (const row of r.rows) {
      map[row.column_name] = {
        min_1: num(row.min_1), min_2: num(row.min_2), max_1: num(row.max_1), max_2: num(row.max_2),
      };
    }
    return map;
  } catch (e) {
    if (e?.code === "42P01") return {}; // relation does not exist yet
    throw e;
  }
};

/**
 * Everything the Process Report screen needs in ONE call.
 * The three store functions are selected by draw date; the UI groups the rows
 * (date / preform / spool / tower / length) without calling the server again.
 *
 * scope:
 *   'range'   (default) — only the spools drawn in [from, to] (date / spool / tower / length views).
 *   'preform'           — full preforms: every spool of any preform drawn in the range, whatever its
 *                         own draw date (Preform-wise view). Requested separately by the UI.
 */
export const getProcessReportS = async ({ from, to, scope = "range" }) => {
  const fullPreform = scope === "preform";
  const [sp, bb, sg, qcColumns, specs] = await Promise.all([
    pool.query(`SELECT * FROM public.fn_processspool_process($1::date, $2::date, $3::boolean)`, [from, to, fullPreform]),
    pool.query(`SELECT * FROM public.fn_processbobbin_process($1::date, $2::date, $3::boolean)`, [from, to, fullPreform]),
    pool.query(`SELECT * FROM public.fn_processsegment_process($1::date, $2::date, $3::boolean)`, [from, to, fullPreform]),
    getQcColumns(),
    getActiveSpecMap(),
  ]);

  const NUM_SPOOL = ["drawn_length", "start_len", "end_len", "preform_weight", "preform_km", "draw_flaw_len",
    "draw_scrap_len", "pt_total_len", "pt_scrap_len", "qc_total_len", "qc_fail_len", "bobbins", "qc_bobbins",
    "draw_yield", "pt_yield", "qc_yield"];
  const spools = sp.rows.map((r) => {
    const o = { ...r, draw_date: ymd(r.draw_date) };
    NUM_SPOOL.forEach((k) => { o[k] = num(r[k]); });
    return o;
  });

  const NUM_BOBBIN = ["fiber_length", "scrap", "pt_machine", "pt_length", "pt_start", "pt_end", "pos_start", "pos_end",
    "drawn_line_speed", "draw_tension", "furnace_power", "furnace_argon", "furnace_he", "tube_he",
    "co2_flow", "n2_flow", "uv_air", "pt_strain", "preform_vendor_id"];
  const bobbins = bb.rows.map((r) => {
    const o = { ...r, draw_date: ymd(r.draw_date), pt_date: ymd(r.pt_date) };
    NUM_BOBBIN.forEach((k) => { o[k] = num(r[k]); });
    return o;
  });

  const segments = sg.rows.map((r) => ({
    ...r, start_pos: num(r.start_pos), end_pos: num(r.end_pos), seg_len: num(r.seg_len), cut_len: num(r.cut_len),
  }));

  return { from, to, qc_columns: qcColumns, specs, spools, bobbins, segments };
};
