import pool from "../../db/postgres.js";

// Rewinding MAIN reason master (table rew_main_reason,
// see Schemas/postgresql/rew_main_reason.sql).
// Categories that group rew_reason_master rows for the REW popup filter.

const MAIN_REASON_MAX = 50; // rew_main_reason.main_reason is VARCHAR(50)

const badRequest = (message) => {
    const err = new Error(message);
    err.status = 400;
    return err;
};

const toBool = (v) => (v === true || v === "true" ? true : v === false || v === "false" ? false : null);

const checkName = (main_reason) => {
    const name = String(main_reason ?? "").trim();
    if (!name) throw badRequest("Main reason is required.");
    if (name.length > MAIN_REASON_MAX) throw badRequest(`Main reason must be at most ${MAIN_REASON_MAX} characters.`);
    return name;
};

/** active: true -> only enabled rows, false -> only disabled rows, undefined -> all */
export const getRewMainReasonsS = async ({ active } = {}) => {
    const flag = toBool(active);
    const result = flag === null
        ? await pool.query(`SELECT * FROM rew_main_reason ORDER BY main_reason`)
        : await pool.query(
            `SELECT * FROM rew_main_reason WHERE is_disable = $1 ORDER BY main_reason`,
            [!flag]
        );
    return result.rows;
};

export const createRewMainReasonS = async ({ main_reason }) => {
    const name = checkName(main_reason);

    const dup = await pool.query(
        `SELECT 1 FROM rew_main_reason WHERE LOWER(TRIM(main_reason)) = LOWER($1) LIMIT 1`,
        [name]
    );
    if (dup.rows.length > 0) throw badRequest(`Main reason "${name}" already exists.`);

    try {
        const result = await pool.query(
            `INSERT INTO rew_main_reason (main_reason) VALUES ($1) RETURNING *`,
            [name]
        );
        return result.rows[0];
    } catch (e) {
        if (e.code === "23505") throw badRequest(`Main reason "${name}" already exists.`);
        throw e;
    }
};

/** Rename and/or enable-disable. Accepts main_reason and/or is_disable. */
export const updateRewMainReasonS = async (id, { main_reason, is_disable }) => {
    const current = (await pool.query(
        `SELECT * FROM rew_main_reason WHERE rew_main_reason_id = $1`, [id]
    )).rows[0];
    if (!current) return null;

    let name = current.main_reason;
    if (main_reason !== undefined) {
        name = checkName(main_reason);
        if (name.toLowerCase() !== current.main_reason.toLowerCase()) {
            const dup = await pool.query(
                `SELECT 1 FROM rew_main_reason
                  WHERE LOWER(TRIM(main_reason)) = LOWER($1) AND rew_main_reason_id <> $2 LIMIT 1`,
                [name, id]
            );
            if (dup.rows.length > 0) throw badRequest(`Main reason "${name}" already exists.`);
        }
    }

    let disable = current.is_disable;
    if (is_disable !== undefined) {
        disable = toBool(is_disable);
        if (disable === null) throw badRequest("is_disable must be true or false.");
    }

    try {
        const result = await pool.query(
            `UPDATE rew_main_reason
                SET main_reason = $2, is_disable = $3, updated_at = NOW()
              WHERE rew_main_reason_id = $1
              RETURNING *`,
            [id, name, disable]
        );
        return result.rows[0];
    } catch (e) {
        if (e.code === "23505") throw badRequest(`Main reason "${name}" already exists.`);
        throw e;
    }
};

export const setRewMainReasonStatusS = async (id, { is_disable }) => {
    const flag = toBool(is_disable);
    if (flag === null) throw badRequest("is_disable must be true or false.");
    const result = await pool.query(
        `UPDATE rew_main_reason SET is_disable = $2, updated_at = NOW()
          WHERE rew_main_reason_id = $1 RETURNING *`,
        [id, flag]
    );
    return result.rows[0] || null;
};
