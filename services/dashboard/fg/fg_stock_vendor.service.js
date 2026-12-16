import pool from "../../../db/postgres.js";

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v) => (v === null || v === undefined ? null : Number(v));

/**
 * Calls fn_fg_stock_by_product_vendor().
 * Returns one row per product_type × vendor × color_type with length buckets
 * (sl / nsl / ml / fl) and 2.1 / 4.2 scrap + yield figures.
 */
export const getFgStockByVendorS = async () => {
  const result = await pool.query(
    `SELECT * FROM public.fn_fg_stock_by_product_vendor()`
  );

  return result.rows.map((r) => ({
    product_type:      r.product_type ?? "",
    preform_vendor_id: r.preform_vendor_id ?? null,
    vendor_initial:    r.vendor_initial ?? "",
    color_type:        r.type ?? "",
    total_bobbins:     num(r.total_bobbins),
    total_length:      num(r.total_length),
    sl:                num(r.sl),
    nsl:               num(r.nsl),
    ml:                num(r.ml),
    fl:                num(r.fl),
    scrap_2_1:         num(r.scrap_2_1),
    yield_2_1:         numOrNull(r.yield_2_1),
    scrap_4_2:         num(r.scrap_4_2),
    yield_4_2:         numOrNull(r.yield_4_2),
  }));
};
