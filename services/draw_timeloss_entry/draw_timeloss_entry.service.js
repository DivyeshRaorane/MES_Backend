import pool from "../../db/postgres.js";

const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

export const createDrawTimelossEntryS = async (payload) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const {
            floor_type, date, shift, operator, shift_incharge,
            rows, logged_in_user,
        } = payload;

        const insertedIds = [];

        for (const row of rows) {
            const result = await client.query(
                `INSERT INTO draw_timeloss_entry (
                    floor_type, entry_date, shift, operator, shift_incharge,
                    dt_no, speed, plan, total_time, draw_length, gap,
                    pm, f_c, c_o, s_up, r_up,
                    bad, bbd, bac, process, maint,
                    utility, eot, mna, speed_loss, trail, no_plan,
                    time_loss, diff,
                    logged_in_user, created_at
                ) VALUES (
                    $1,$2,$3,$4,$5,
                    $6,$7,$8,$9,$10,$11,
                    $12,$13,$14,$15,$16,
                    $17,$18,$19,$20,$21,
                    $22,$23,$24,$25,$26,$27,
                    $28,$29,
                    $30, NOW()
                ) RETURNING id`,
                [
                    floor_type, date, shift, operator ?? null, shift_incharge ?? null,
                    num(row.dt_no), num(row.speed), num(row.plan), num(row.total_time), num(row.draw_length), num(row.gap),
                    num(row.pm), num(row.f_c), num(row.c_o), num(row.s_up), num(row.r_up),
                    num(row.bad), num(row.bbd), num(row.bac), num(row.process), num(row.maint),
                    num(row.utility), num(row.eot), num(row.mna), num(row.speed_loss), num(row.trail), num(row.no_plan),
                    num(row.time_loss), num(row.diff),
                    logged_in_user,
                ]
            );

            insertedIds.push(result.rows[0].id);
        }

        await client.query("COMMIT");

        return {
            success: true,
            message: `Draw timeloss entry saved for ${insertedIds.length} towers.`,
            ids: insertedIds,
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

/* ── Update an existing Draw TimeLoss Entry (same key: floor + date + shift).
     Strategy: delete the existing 4 tower rows for this key, then re-insert.
     Returns { found: false } when nothing matched. ── */
export const updateDrawTimelossEntryS = async (payload) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const {
            floor_type, date, shift, operator, shift_incharge,
            rows, logged_in_user,
        } = payload;

        const del = await client.query(
            `DELETE FROM draw_timeloss_entry WHERE entry_date = $1 AND shift = $2 AND floor_type = $3`,
            [date, shift, floor_type]
        );
        if (del.rowCount === 0) {
            await client.query("ROLLBACK");
            return { success: false, found: false, message: "No existing timeloss entry found for this floor, date & shift." };
        }

        const insertedIds = [];

        for (const row of rows) {
            const result = await client.query(
                `INSERT INTO draw_timeloss_entry (
                    floor_type, entry_date, shift, operator, shift_incharge,
                    dt_no, speed, plan, total_time, draw_length, gap,
                    pm, f_c, c_o, s_up, r_up,
                    bad, bbd, bac, process, maint,
                    utility, eot, mna, speed_loss, trail, no_plan,
                    time_loss, diff,
                    logged_in_user, created_at
                ) VALUES (
                    $1,$2,$3,$4,$5,
                    $6,$7,$8,$9,$10,$11,
                    $12,$13,$14,$15,$16,
                    $17,$18,$19,$20,$21,
                    $22,$23,$24,$25,$26,$27,
                    $28,$29,
                    $30, NOW()
                ) RETURNING id`,
                [
                    floor_type, date, shift, operator ?? null, shift_incharge ?? null,
                    num(row.dt_no), num(row.speed), num(row.plan), num(row.total_time), num(row.draw_length), num(row.gap),
                    num(row.pm), num(row.f_c), num(row.c_o), num(row.s_up), num(row.r_up),
                    num(row.bad), num(row.bbd), num(row.bac), num(row.process), num(row.maint),
                    num(row.utility), num(row.eot), num(row.mna), num(row.speed_loss), num(row.trail), num(row.no_plan),
                    num(row.time_loss), num(row.diff),
                    logged_in_user,
                ]
            );

            insertedIds.push(result.rows[0].id);
        }

        await client.query("COMMIT");

        return {
            success: true,
            found: true,
            message: `Draw timeloss entry updated for ${insertedIds.length} towers.`,
            ids: insertedIds,
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

/* ── Fetch an existing timeloss entry by floor + date + shift (header + all towers) ── */
export const getDrawTimelossByKeyS = async ({ floor_type, date, shift }) => {
    const { rows } = await pool.query(
        `SELECT floor_type, entry_date, shift, operator, shift_incharge,
                dt_no, speed, plan, total_time, draw_length, gap,
                pm, f_c, c_o, s_up, r_up,
                bad, bbd, bac, process, maint,
                utility, eot, mna, speed_loss, trail, no_plan,
                time_loss, diff
         FROM draw_timeloss_entry
         WHERE entry_date = $1 AND shift = $2 AND floor_type = $3
         ORDER BY dt_no`,
        [date, shift, floor_type]
    );

    if (!rows.length) {
        return { success: true, found: false, data: null };
    }

    const h = rows[0];
    return {
        success: true,
        found: true,
        data: {
            floor_type: h.floor_type,
            operator: h.operator,
            shift_incharge: h.shift_incharge,
            rows: rows.map((r) => ({
                dt_no: r.dt_no,
                speed: r.speed,
                plan: r.plan,
                total_time: r.total_time,
                draw_length: r.draw_length,
                gap: r.gap,
                pm: r.pm,
                f_c: r.f_c,
                c_o: r.c_o,
                s_up: r.s_up,
                r_up: r.r_up,
                bad: r.bad,
                bbd: r.bbd,
                bac: r.bac,
                process: r.process,
                maint: r.maint,
                utility: r.utility,
                eot: r.eot,
                mna: r.mna,
                speed_loss: r.speed_loss,
                trail: r.trail,
                no_plan: r.no_plan,
                time_loss: r.time_loss,
                diff: r.diff,
            })),
        },
    };
};
