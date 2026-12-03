import pool from "../../../db/postgres.js";

/**
 * PT stock summary from mat_stock (uom = KM).
 * - total_km: SUM(balance_qty) across all KM rows
 * - spool_batches: how many mat_stock rows carry KM
 * - materials: per-m_code breakdown (km + batch count)
 */
export const getPtStockS = async () => {
  const [totalRes, mcodeRes] = await Promise.all([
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
  ]);

  const t = totalRes.rows[0] ?? {};

  return {
    total_km:     Number(t.total_km ?? 0),
    batches:      Number(t.batches ?? 0),
    materials:    mcodeRes.rows.map((r) => ({
      m_code:   r.m_code,
      km:       Number(r.km ?? 0),
      batches:  Number(r.batches ?? 0),
    })),
  };
};
