import pool from "../../db/postgres.js";

export const createDrawShiftPlanS = async (payload) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const { plan_date, shift, die_operator, ground_operator, furnace_operator, shift_incharge, towers, logged_in_user } = payload;

        for (const tower of towers) {
            await client.query(
                `INSERT INTO draw_shift_plan (
                    "plan_date", shift, die_operator, ground_operator, furnace_operator, shift_incharge,
                    tower_no, line_speed, total_time, pm_tl, fur_cl_time, ch_ov_tl,
                    s_up, r_up, downtime, plan_time, plan, logged_in_user
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
                [
                    plan_date, shift, die_operator, ground_operator, furnace_operator, shift_incharge,
                    tower.tower_no, tower.line_speed, tower.total_time, tower.pm_tl,
                    tower.fur_cl_time, tower.ch_ov_tl, tower.s_up, tower.r_up,
                    tower.downtime, tower.plan_time, tower.plan, logged_in_user
                ]
            );
        }

        await client.query("COMMIT");
        return { success: true, message: `Shift plan saved for ${towers.length} towers.` };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

/* ── Update an existing shift plan (same key: date + shift).
     Strategy: delete the 4 existing tower rows for this key, then re-insert.
     Returns { found: false } (no rollback side-effects) when nothing matched. ── */
export const updateDrawShiftPlanS = async (payload) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const { plan_date, shift, die_operator, ground_operator, furnace_operator, shift_incharge, towers, logged_in_user } = payload;

        const del = await client.query(
            `DELETE FROM draw_shift_plan WHERE plan_date = $1 AND shift = $2`,
            [plan_date, shift]
        );
        if (del.rowCount === 0) {
            await client.query("ROLLBACK");
            return { success: false, found: false, message: "No existing shift plan found for this date & shift." };
        }

        for (const tower of towers) {
            await client.query(
                `INSERT INTO draw_shift_plan (
                    "plan_date", shift, die_operator, ground_operator, furnace_operator, shift_incharge,
                    tower_no, line_speed, total_time, pm_tl, fur_cl_time, ch_ov_tl,
                    s_up, r_up, downtime, plan_time, plan, logged_in_user
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
                [
                    plan_date, shift, die_operator, ground_operator, furnace_operator, shift_incharge,
                    tower.tower_no, tower.line_speed, tower.total_time, tower.pm_tl,
                    tower.fur_cl_time, tower.ch_ov_tl, tower.s_up, tower.r_up,
                    tower.downtime, tower.plan_time, tower.plan, logged_in_user
                ]
            );
        }

        await client.query("COMMIT");
        return { success: true, found: true, message: `Shift plan updated for ${towers.length} towers.` };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

/* ── Does a plan exist for this date + shift? (used to gate the shift report) ── */
export const drawShiftPlanExistsS = async ({ plan_date, shift }) => {
    const { rows } = await pool.query(
        `SELECT 1 FROM draw_shift_plan WHERE plan_date = $1 AND shift = $2 LIMIT 1`,
        [plan_date, shift]
    );
    return rows.length > 0;
};

/* ── Fetch an existing shift plan by date + shift (header + all towers) ── */
export const getDrawShiftPlanByDateShiftS = async ({ plan_date, shift }) => {
    const { rows } = await pool.query(
        `SELECT dsp_id, plan_date, shift, die_operator, ground_operator, furnace_operator, shift_incharge,
                tower_no, line_speed, total_time, pm_tl, fur_cl_time, ch_ov_tl,
                s_up, r_up, downtime, plan_time, plan
         FROM draw_shift_plan
         WHERE plan_date = $1 AND shift = $2
         ORDER BY tower_no`,
        [plan_date, shift]
    );

    if (!rows.length) {
        return { success: true, found: false, data: null };
    }

    const h = rows[0];
    return {
        success: true,
        found: true,
        data: {
            plan_date: h.plan_date,
            shift: h.shift,
            die_operator: h.die_operator,
            ground_operator: h.ground_operator,
            furnace_operator: h.furnace_operator,
            shift_incharge: h.shift_incharge,
            towers: rows.map((r) => ({
                tower_no: r.tower_no,
                line_speed: r.line_speed,
                total_time: r.total_time,
                pm_tl: r.pm_tl,
                fur_cl_time: r.fur_cl_time,
                ch_ov_tl: r.ch_ov_tl,
                s_up: r.s_up,
                r_up: r.r_up,
                downtime: r.downtime,
                plan_time: r.plan_time,
                plan: r.plan,
            })),
        },
    };
};
