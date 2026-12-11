import pool from "../../db/postgres.js";

const round3 = (v) => Number(Number(v).toFixed(3));

/**
 * All fg_color bobbins for a colour job card.
 * Same shape the Colour Job Card list uses, so the admin screen can reuse it.
 */
export const getJobCardColorBobbinsS = async (col_jcard_no) => {
    const result = await pool.query(
        `SELECT
            fg_color_id, bobbin_no, bobbin_fid, current_color, require_color,
            total_length, balance_length, is_done, request_by, "date", created_at, remark
         FROM fg_color
         WHERE col_jcard_no = $1
         ORDER BY created_at ASC`,
        [col_jcard_no]
    );

    if (result.rows.length === 0) {
        return { success: false, message: "No bobbins found for this job card." };
    }

    return { success: true, data: result.rows };
};

/**
 * Change the required colour of one fg_color bobbin.
 * Allowed only while colouring has NOT started (balance_length === total_length
 * and not done). The row is locked (FOR UPDATE) and the rule is re-checked under
 * the lock, so this can never race with a live Colouring Entry save.
 */
export const updateBobbinRequireColorS = async (fg_color_id, require_color) => {
    const newColor = String(require_color || "").trim();
    if (!fg_color_id) return { success: false, message: "fg_color_id is required.", status: 400 };
    if (!newColor) return { success: false, message: "Required colour is required.", status: 400 };

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // Lock the row so a concurrent colouring save waits for this to finish.
        const fgResult = await client.query(
            `SELECT fg_color_id, bobbin_no, bobbin_fid, current_color, require_color,
                    total_length, balance_length, is_done
               FROM fg_color
              WHERE fg_color_id = $1
              FOR UPDATE`,
            [fg_color_id]
        );

        if (fgResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return { success: false, message: "Bobbin not found.", status: 404 };
        }

        const fg = fgResult.rows[0];

        // Re-check (under the lock) that colouring has not started.
        if (fg.is_done === true) {
            await client.query("ROLLBACK");
            return { success: false, message: "Colouring is already completed for this bobbin.", data: fg };
        }

        const total = round3(fg.total_length);
        const balance = round3(fg.balance_length !== null ? fg.balance_length : fg.total_length);
        if (Math.abs(total - balance) >= 0.001) {
            await client.query("ROLLBACK");
            return {
                success: false,
                message: `Colouring has already started for ${fg.bobbin_no} (balance ${balance} of ${total} KM). Required colour cannot be changed.`,
                data: fg,
            };
        }

        if (newColor === String(fg.require_color || "").trim()) {
            await client.query("ROLLBACK");
            return { success: false, message: "Required colour is unchanged.", data: fg, status: 400 };
        }

        const updated = await client.query(
            `UPDATE fg_color
                SET require_color = $1
              WHERE fg_color_id = $2
            RETURNING fg_color_id, bobbin_no, bobbin_fid, current_color, require_color,
                      total_length, balance_length, is_done`,
            [newColor, fg_color_id]
        );

        await client.query("COMMIT");

        return {
            success: true,
            message: `${updated.rows[0].bobbin_no}: required colour changed to ${newColor}.`,
            data: updated.rows[0],
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};
