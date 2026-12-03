import pool from "../../../db/postgres.js";

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

/**
 * Calls fn_fg_stock_dashbard().
 * Returns grouped rows: product_type, fiber_color, pt_strain, coating_type,
 * vendor_initial, total_bobbins, total_fiber_length.
 */
export const getFgStockS = async () => {
  const result = await pool.query(`SELECT * FROM public.fn_fg_stock_dashbard()`);

  return result.rows.map((r) => ({
    product_type:       r.product_type ?? '',
    fiber_color:        r.fiber_color ?? '',
    pt_strain:          r.pt_strain ?? '',
    coating_type:       r.coating_type ?? '',
    preform_vendor_id:  r.preform_vendor_id ?? null,
    vendor_initial:     r.vendor_initial ?? '',
    total_bobbins:      num(r.total_bobbins),
    total_fiber_length: num(r.total_fiber_length),
  }));
};
