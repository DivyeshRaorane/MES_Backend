import pool from "../../../db/postgres.js";
import { getQcColumns } from "./process_report.service.js";

const validationError = (message) => Object.assign(new Error(message), { statusCode: 400 });

// null / undefined / '' -> null, otherwise a finite number (or throws).
const toNumberOrNull = (value, label) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw validationError(`${label} must be a number`);
  return n;
};

/** All spec rows (every seeded QC parameter), ordered like qc_entry. */
export const getProcessReportSpecS = async () => {
  const [specRes, columns] = await Promise.all([
    pool.query(
      `SELECT column_name, min_1, min_2, max_1, max_2, is_active, updated_by, updated_at
         FROM public.process_report_spec`
    ),
    getQcColumns(),
  ]);

  const toNum = (v) => (v === null || v === undefined ? null : Number(v));
  const bySpec = new Map(specRes.rows.map((r) => [r.column_name, r]));

  // Start from the live qc_entry column order so new parameters always appear,
  // then append any spec rows for columns no longer in qc_entry.
  const order = [...columns];
  for (const r of specRes.rows) if (!columns.includes(r.column_name)) order.push(r.column_name);

  return order.map((col) => {
    const r = bySpec.get(col);
    return {
      column_name: col,
      min_1: r ? toNum(r.min_1) : null,
      min_2: r ? toNum(r.min_2) : null,
      max_1: r ? toNum(r.max_1) : null,
      max_2: r ? toNum(r.max_2) : null,
      is_active: r ? !!r.is_active : false,
      updated_by: r ? r.updated_by : null,
      updated_at: r ? r.updated_at : null,
    };
  });
};

/**
 * specs: [{ column_name, min_1, min_2, max_1, max_2, is_active }]
 * Every row is validated first; nothing is written if any row is invalid.
 */
export const upsertProcessReportSpecS = async (specs, updated_by = null) => {
  if (!Array.isArray(specs) || specs.length === 0) {
    throw validationError("specs must be a non-empty array");
  }

  // The report now colours every selectable column, not only qc_entry parameters: draw-process
  // parameters (draw_entry columns), the count/yield metrics, draw flaws (flaw:<type>) and REW/FAIL
  // reasons (reason:<name>) all carry synthetic keys that are not qc_entry columns. The key list is
  // owned by the admin panel, so here we accept any non-empty key that fits the column_name field.
  const cleaned = specs.map((s, i) => {
    const label = `specs[${i}]`;
    const key = s && typeof s.column_name === "string" ? s.column_name.trim() : "";
    if (!key || key.length > 100) {
      throw validationError(`${label}.column_name is invalid`);
    }
    const min_1 = toNumberOrNull(s.min_1, `${label}.min_1`);
    const min_2 = toNumberOrNull(s.min_2, `${label}.min_2`);
    const max_1 = toNumberOrNull(s.max_1, `${label}.max_1`);
    const max_2 = toNumberOrNull(s.max_2, `${label}.max_2`);
    const is_active = !!s.is_active;

    // thresholds, where present, must be ordered min_1 <= min_2 <= max_1 <= max_2
    const ordered = [min_1, min_2, max_1, max_2].filter((v) => v !== null);
    for (let k = 1; k < ordered.length; k++) {
      if (ordered[k] < ordered[k - 1]) {
        throw validationError(`${label}: thresholds must be in order min_1 <= min_2 <= max_1 <= max_2`);
      }
    }
    if (is_active && ordered.length === 0) {
      throw validationError(`${label}: an active parameter needs at least one threshold`);
    }
    return { column_name: key, min_1, min_2, max_1, max_2, is_active };
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const s of cleaned) {
      await client.query(
        `INSERT INTO public.process_report_spec
           (column_name, min_1, min_2, max_1, max_2, is_active, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (column_name) DO UPDATE
         SET min_1 = EXCLUDED.min_1,
             min_2 = EXCLUDED.min_2,
             max_1 = EXCLUDED.max_1,
             max_2 = EXCLUDED.max_2,
             is_active = EXCLUDED.is_active,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()`,
        [s.column_name, s.min_1, s.min_2, s.max_1, s.max_2, s.is_active, updated_by]
      );
    }
    await client.query("COMMIT");
    return cleaned.length;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};
