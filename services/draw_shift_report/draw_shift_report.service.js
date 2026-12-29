import pool from "../../db/postgres.js";

const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

// Round to match NUMERIC scale on the columns.
const r3 = (n) => Math.round(n * 1000) / 1000;
const r2 = (n) => Math.round(n * 100) / 100;

export const createDrawShiftReportS = async (payload) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const {
            date, shft, gr_f_opr, die, furnace_opr, sic, maint,
            towers, logged_in_user,
        } = payload;

        const reportIds = [];

        for (const tower of towers) {
            const speed = num(tower.speed);
            const preforms = Array.isArray(tower.preforms) ? tower.preforms : [];

            // Plan is the target linked from the Draw Shift Plan (downtime-adjusted),
            // supplied/edited by the client — store it as given.
            // Drawn & efficiency are still recomputed server-side (never trust client math).
            const plan = r3(num(tower.plan));
            const drawn_length = r3(preforms.reduce((sum, p) => sum + num(p.act_length), 0));
            const efficiency = r2(plan > 0 ? (drawn_length / plan) * 100 : 0);

            // Parent row (one per tower).
            const parentRes = await client.query(
                `INSERT INTO draw_shift_report (
                    report_date, shft, gr_f_opr, die, furnace_opr, sic, maint,
                    dt, speed, plan, drawn_length, efficiency,
                    logged_in_user, created_at
                ) VALUES (
                    $1,$2,$3,$4,$5,$6,$7,
                    $8,$9,$10,$11,$12,
                    $13, now()
                ) RETURNING id`,
                [
                    date, shft, gr_f_opr ?? null, die ?? null, furnace_opr ?? null, sic ?? null, maint ?? null,
                    num(tower.dt), speed, plan, drawn_length, efficiency,
                    logged_in_user,
                ]
            );

            const reportDtId = parentRes.rows[0].id;
            reportIds.push(reportDtId);

            // Child preform rows.
            for (const p of preforms) {
                await client.query(
                    `INSERT INTO draw_shift_report_preform (
                        report_dt_id, preform_id, spool_id, act_length,
                        c_o, f_c, d_c, furnace_e_seq, breaks, activities, created_at
                    ) VALUES (
                        $1,$2,$3,$4,
                        $5,$6,$7,$8,$9,$10, now()
                    )`,
                    [
                        reportDtId,
                        p.preform_id ?? null,
                        p.spool_id ?? null,
                        num(p.act_length),
                        num(p.c_o),
                        num(p.f_c),
                        num(p.d_c),
                        p.furnace_e_seq ?? null,
                        num(p.breaks),
                        p.activities ?? null,
                    ]
                );
            }
        }

        await client.query("COMMIT");

        return {
            success: true,
            message: `Draw shift report saved for ${reportIds.length} towers.`,
            report_ids: reportIds,
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

/* ── Update an existing Draw Shift Report (same key: date + shft).
     Strategy: delete the existing preform children + parent rows for this key,
     then re-insert (drawn/efficiency recomputed server-side, as on create).
     Returns { found: false } when nothing matched. ── */
export const updateDrawShiftReportS = async (payload) => {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const {
            date, shft, gr_f_opr, die, furnace_opr, sic, maint,
            towers, logged_in_user,
        } = payload;

        // Remove children first (FK on report_dt_id), then the parent rows.
        await client.query(
            `DELETE FROM draw_shift_report_preform
             WHERE report_dt_id IN (
                 SELECT id FROM draw_shift_report WHERE report_date = $1 AND shft = $2
             )`,
            [date, shft]
        );
        const delParent = await client.query(
            `DELETE FROM draw_shift_report WHERE report_date = $1 AND shft = $2`,
            [date, shft]
        );
        if (delParent.rowCount === 0) {
            await client.query("ROLLBACK");
            return { success: false, found: false, message: "No existing shift report found for this date & shift." };
        }

        const reportIds = [];

        for (const tower of towers) {
            const speed = num(tower.speed);
            const preforms = Array.isArray(tower.preforms) ? tower.preforms : [];

            const plan = r3(num(tower.plan));
            const drawn_length = r3(preforms.reduce((sum, p) => sum + num(p.act_length), 0));
            const efficiency = r2(plan > 0 ? (drawn_length / plan) * 100 : 0);

            const parentRes = await client.query(
                `INSERT INTO draw_shift_report (
                    report_date, shft, gr_f_opr, die, furnace_opr, sic, maint,
                    dt, speed, plan, drawn_length, efficiency,
                    logged_in_user, created_at
                ) VALUES (
                    $1,$2,$3,$4,$5,$6,$7,
                    $8,$9,$10,$11,$12,
                    $13, now()
                ) RETURNING id`,
                [
                    date, shft, gr_f_opr ?? null, die ?? null, furnace_opr ?? null, sic ?? null, maint ?? null,
                    num(tower.dt), speed, plan, drawn_length, efficiency,
                    logged_in_user,
                ]
            );

            const reportDtId = parentRes.rows[0].id;
            reportIds.push(reportDtId);

            for (const p of preforms) {
                await client.query(
                    `INSERT INTO draw_shift_report_preform (
                        report_dt_id, preform_id, spool_id, act_length,
                        c_o, f_c, d_c, furnace_e_seq, breaks, activities, created_at
                    ) VALUES (
                        $1,$2,$3,$4,
                        $5,$6,$7,$8,$9,$10, now()
                    )`,
                    [
                        reportDtId,
                        p.preform_id ?? null,
                        p.spool_id ?? null,
                        num(p.act_length),
                        num(p.c_o),
                        num(p.f_c),
                        num(p.d_c),
                        p.furnace_e_seq ?? null,
                        num(p.breaks),
                        p.activities ?? null,
                    ]
                );
            }
        }

        await client.query("COMMIT");

        return {
            success: true,
            found: true,
            message: `Draw shift report updated for ${reportIds.length} towers.`,
            report_ids: reportIds,
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

/* ── Does a report exist for this date + shift? (used to gate the timeloss entry) ── */
export const drawShiftReportExistsS = async ({ date, shft }) => {
    const { rows } = await pool.query(
        `SELECT 1 FROM draw_shift_report WHERE report_date = $1 AND shft = $2 LIMIT 1`,
        [date, shft]
    );
    return rows.length > 0;
};

/* ── Fetch an existing report by date + shift (header + all 4 DTs + their preforms) ──
   Response mirrors the frontend's expected shape:
   { success, found, data: { date, shft, gr_f_opr, die, furnace_opr, sic, maint,
     towers: [{ dt, speed, plan, drawn_length, efficiency, preforms:[...] }] } } */
export const getDrawShiftReportByDateShiftS = async ({ date, shft }) => {
    const { rows: parents } = await pool.query(
        `SELECT id, to_char(report_date, 'YYYY-MM-DD') AS report_date,
                shft, gr_f_opr, die, furnace_opr, sic, maint,
                dt, speed, plan, drawn_length, efficiency
         FROM draw_shift_report
         WHERE report_date = $1 AND shft = $2
         ORDER BY dt`,
        [date, shft]
    );

    if (!parents.length) {
        return { success: true, found: false, data: null };
    }

    const parentIds = parents.map((p) => p.id);

    // ctid preserves physical insertion order within each DT (all rows share now() for created_at).
    const { rows: preformRows } = await pool.query(
        `SELECT report_dt_id, preform_id, spool_id, act_length,
                c_o, f_c, d_c, furnace_e_seq, breaks, activities
         FROM draw_shift_report_preform
         WHERE report_dt_id = ANY($1)
         ORDER BY report_dt_id, ctid`,
        [parentIds]
    );

    const byParent = new Map();
    for (const pf of preformRows) {
        if (!byParent.has(pf.report_dt_id)) byParent.set(pf.report_dt_id, []);
        byParent.get(pf.report_dt_id).push({
            preform_id: pf.preform_id,
            spool_id: pf.spool_id,
            act_length: pf.act_length,
            c_o: pf.c_o,
            f_c: pf.f_c,
            d_c: pf.d_c,
            furnace_e_seq: pf.furnace_e_seq,
            breaks: pf.breaks,
            activities: pf.activities,
        });
    }

    const h = parents[0];
    return {
        success: true,
        found: true,
        data: {
            date: h.report_date,
            shft: h.shft,
            gr_f_opr: h.gr_f_opr,
            die: h.die,
            furnace_opr: h.furnace_opr,
            sic: h.sic,
            maint: h.maint,
            towers: parents.map((p) => ({
                dt: p.dt,
                speed: p.speed,
                plan: p.plan,
                drawn_length: p.drawn_length,
                efficiency: p.efficiency,
                preforms: byParent.get(p.id) || [],
            })),
        },
    };
};
