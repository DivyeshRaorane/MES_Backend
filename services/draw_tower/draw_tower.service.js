import pool from "../../db/postgres.js";

export const createTowerS = async(payload)=>{
    const {tower_no} = payload;

    const query = `
    INSERT INTO draw_tower (tower_no)
    VALUES ($1)
    RETURNING *;
    `;

    const result = await pool.query(query,[tower_no]);
    return result.rows[0];
};

export const getTowerS = async (is_active = null, disable = null) => {
  let query = `SELECT * FROM draw_tower`;
  const params = [];
  const where = [];

  if (is_active !== null && is_active !== undefined) {
    params.push(is_active);
    where.push(`is_active = $${params.length}`);
  }

  if (disable !== null && disable !== undefined) {
    params.push(disable);
    where.push(`disable = $${params.length}`);
  }

  if (where.length) query += ` WHERE ${where.join(" AND ")}`;

  const result = await pool.query(query, params);
  return result.rows;
};