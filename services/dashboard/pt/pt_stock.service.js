import pool from "../../../db/postgres.js";

/**
 * PT stock summary from mat_stock (uom = KM), plus Rewinding & Coloring WIP.
 * - total_km: SUM(balance_qty) across all KM rows
 * - batches: how many mat_stock rows carry KM
 * - materials: per-m_code breakdown (km + batch count)
 * - rew_wip_km / rew_wip_count:   SUM(balance_length)/COUNT from fg_rewind where is_rew_done = false
 * - color_wip_km / color_wip_count: SUM(balance_length)/COUNT from fg_color  where is_done     = false
 */
export const getPtStockS = async () => {
  const [totalRes, mcodeRes, rewRes, colorRes] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(balance_qty), 0)::numeric AS total_km,
              COUNT(*)::bigint         AS batches
         FROM mat_stock
        WHERE uom = 'KM'`
    ),
    pool.query(
      `SELECT m_code,
              COALESCE(SUM(balance_qty), 0)::numeric AS km,
              COUNT(*)::bigint                        AS batches
         FROM mat_stock
        WHERE uom = 'KM'
        GROUP BY m_code
        ORDER BY km DESC`
    ),
    pool.query(
      `SELECT COALESCE(SUM(balance_length), 0)::numeric AS km,
              COUNT(*)::bigint                          AS cnt
         FROM fg_rewind
        WHERE is_rew_done = false`
    ),
    pool.query(
      `SELECT COALESCE(SUM(balance_length), 0)::numeric AS km,
              COUNT(*)::bigint                          AS cnt
         FROM fg_color
        WHERE is_done = false`
    ),
  ]);

  const t   = totalRes.rows[0] ?? {};
  const rew = rewRes.rows[0] ?? {};
  const col = colorRes.rows[0] ?? {};

  return {
    total_km:     Number(t.total_km ?? 0),
    batches:      Number(t.batches ?? 0),
    materials:    mcodeRes.rows.map((r) => ({
      m_code:   r.m_code,
      km:       Number(r.km ?? 0),
      batches:  Number(r.batches ?? 0),
    })),
    rew_wip_km:      Number(rew.km ?? 0),
    rew_wip_count:   Number(rew.cnt ?? 0),
    color_wip_km:    Number(col.km ?? 0),
    color_wip_count: Number(col.cnt ?? 0),
  };
};
