import pool from "../../db/postgres.js";

// Rewinding Reason master (table rew_reason_master, see Schemas/postgresql/rew_reason_master.sql)

const REASON_MAX = 20;      // qc_entry.reason is VARCHAR(20)
const SUB_REASON_MAX = 300; // qc_entry.remark is VARCHAR(300)

const badRequest = (message) => {
    const err = new Error(message);
    err.status = 400;
    return err;
};

// The Rewinding scan treats any remark containing "Cut from" as a CUT
// (rewinding.service.js), so a sub-reason must never contain it.
const checkSubReason = (sub_reason) => {
    const text = String(sub_reason ?? "").trim();
    if (!text) throw badRequest("Sub-reason is required.");
    if (text.length > SUB_REASON_MAX) throw badRequest(`Sub-reason must be at most ${SUB_REASON_MAX} characters.`);
    if (/cut\s+from/i.test(text)) throw badRequest('Sub-reason must not contain the text "Cut from".');
    return text;
};

const toBool = (v) => (v === true || v === "true" ? true : v === false || v === "false" ? false : null);

/** active: true -> only enabled rows, false -> only disabled rows, undefined -> all */
export const getRewReasonsS = async ({ active } = {}) => {
    const flag = toBool(active);
    const result = flag === null
        ? await pool.query(`SELECT * FROM rew_reason_master ORDER BY rew_reason_id`)
        : await pool.query(
            `SELECT * FROM rew_reason_master WHERE is_disable = $1 ORDER BY reason`,
            [!flag]
        );
    return result.rows;
};

export const createRewReasonS = async ({ reason, sub_reason, is_copy }) => {
    const name = String(reason ?? "").trim();
    if (!name) throw badRequest("Reason is required.");
    if (name.length > REASON_MAX) throw badRequest(`Reason must be at most ${REASON_MAX} characters.`);
    const subText = checkSubReason(sub_reason);
    const copy = is_copy === undefined ? false : toBool(is_copy);
    if (copy === null) throw badRequest("is_copy must be true or false.");

    const dup = await pool.query(
        `SELECT 1 FROM rew_reason_master WHERE LOWER(TRIM(reason)) = LOWER($1) LIMIT 1`,
        [name]
    );
    if (dup.rows.length > 0) throw badRequest(`Reason "${name}" already exists.`);

    try {
        const result = await pool.query(
            `INSERT INTO rew_reason_master (reason, sub_reason, is_copy)
             VALUES ($1, $2, $3) RETURNING *`,
            [name, subText, copy]
        );
        return result.rows[0];
    } catch (e) {
        if (e.code === "23505") throw badRequest(`Reason "${name}" already exists.`);
        throw e;
    }
};

/** Edit sub_reason and/or is_copy. The reason name is locked after create. */
export const updateRewReasonS = async (id, { reason, sub_reason, is_copy }) => {
    const current = (await pool.query(
        `SELECT * FROM rew_reason_master WHERE rew_reason_id = $1`, [id]
    )).rows[0];
    if (!current) return null;

    if (reason !== undefined && String(reason).trim() !== current.reason) {
        throw badRequest("Reason name cannot be changed. Disable it and create a new reason instead.");
    }

    const subText = sub_reason === undefined ? current.sub_reason : checkSubReason(sub_reason);
    const copy = is_copy === undefined ? current.is_copy : toBool(is_copy);
    if (copy === null) throw badRequest("is_copy must be true or false.");

    const result = await pool.query(
        `UPDATE rew_reason_master
            SET sub_reason = $2, is_copy = $3, updated_at = NOW()
          WHERE rew_reason_id = $1
          RETURNING *`,
        [id, subText, copy]
    );
    return result.rows[0];
};

export const setRewReasonStatusS = async (id, { is_disable }) => {
    const flag = toBool(is_disable);
    if (flag === null) throw badRequest("is_disable must be true or false.");
    const result = await pool.query(
        `UPDATE rew_reason_master SET is_disable = $2, updated_at = NOW()
          WHERE rew_reason_id = $1 RETURNING *`,
        [id, flag]
    );
    return result.rows[0] || null;
};
