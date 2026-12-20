import pool from "../../db/postgres.js";
import { generateNextFinalBatchId, parseDateOrNow } from "./d2_batch_id.service.js";

export const validateBobbinForD2S = async (bobbin_no, restricted) => {
    // Step 1: Check bobbin exists
    const bobbinResult = await pool.query(
        `SELECT bobbin_no, fid, fiber_type, fiber_color, d2_issue
         FROM bobbin_entries WHERE bobbin_no = $1`,
        [bobbin_no]
    );

    if (bobbinResult.rows.length === 0) {
        return { success: false, message: "Bobbin not found." };
    }

    const bobbin = bobbinResult.rows[0];

    // Get temp_grade and final_grade from qc_entry_temp
    const qcTempResult = await pool.query(
        `SELECT temp_grade, final_grade FROM qc_entry_temp WHERE bobbin_no = $1 LIMIT 1`,
        [bobbin_no]
    );

    const temp_grade = qcTempResult.rows[0]?.temp_grade || null;
    const final_grade = qcTempResult.rows[0]?.final_grade || null;

    // Step 2: Check d2_issue
    if (bobbin.d2_issue === true) {
        return { success: false, message: "This bobbin is already issued for D2." };
    };

        // Step 2.1: Bobbin must have a QC entry before it can go to D2
    const qcEntryResult = await pool.query(
        `SELECT 1 FROM qc_entry WHERE bobbin_no = $1 LIMIT 1`,
        [bobbin_no]
    );

    if (qcEntryResult.rows.length === 0) {
        return {
            success: false,
            message: "Please submit QC for this bobbin first, then it can be processed for D2."
        };
    }


    // Step 3: Restricted vs Not-Restricted
    if (restricted) {
        // Check PV status
        const pvResult = await pool.query(
            `SELECT pv_entry_id FROM pv_entries WHERE bobbin_no = $1`,
            [bobbin_no]
        );

        return {
            success: true,
            data: {
                bobbin_no: bobbin.bobbin_no,
                bobbin_fid: bobbin.fid,
                fiber_type: bobbin.fiber_type,
                fiber_color: bobbin.fiber_color,
                temp_grade,
                final_grade,
                d2_issue: bobbin.d2_issue,
                pv_completed: pvResult.rows.length > 0
            }
        };
    } else {
        // Check temp_grade
        if (temp_grade === 'REW') {
            return { success: false, message: "This bobbin cannot be issued because its temporary grade is REW." };
        }
        if (temp_grade === 'FAIL') {
            return { success: false, message: "This bobbin cannot be issued because its temporary grade is FAIL." };
        }
        if(final_grade === "REW"){
            return { success: false, message: "This bobbin cannot be issued because its Final grade is REW." };
        }
        if(final_grade === "FAIL"){
            return { success: false, message: "This bobbin cannot be issued because its Final grade is FAIL." };
        }

        return {
            success: true,
            data: {
                bobbin_no: bobbin.bobbin_no,
                bobbin_fid: bobbin.fid,
                fiber_type: bobbin.fiber_type,
                fiber_color: bobbin.fiber_color,
                temp_grade,
                final_grade,
                d2_issue: bobbin.d2_issue,
                pv_completed: null
            }
        };
    }
};

export const submitD2IssueS = async (payload) => {
    const { d2_batch_id: draft_batch_id, start_operator, d2_start_date, d2_start_time,
            chamber, process_hours = null, bobbins, h2_bobbins, logged_in_user } = payload;

    if (!draft_batch_id) {
        throw new Error("d2_batch_id (draft id) is required.");
    }
    if (!Array.isArray(bobbins) || bobbins.length === 0) {
        throw new Error("At least one bobbin is required to submit a D2 Issue.");
    }

    // H2 selection is optional: D2 issue is allowed with no bobbin marked for H2.
    const h2List = Array.isArray(h2_bobbins) ? h2_bobbins : [];
    const h2Set = new Set(h2List.map((b) => b.bobbin_no));
    const issuedSet = new Set(bobbins.map((b) => b.bobbin_no));
    const invalidH2 = [...h2Set].filter((no) => !issuedSet.has(no));

    if (invalidH2.length > 0) {
        throw new Error(`H2 bobbin(s) not part of this D2 issue: ${invalidH2.join(", ")}`);
    }

    // Mint the final batch id up front. The generator reserves it in its own
    // retry-protected transaction against d2_batch_id_seq, so the number is
    // unique across concurrent submits for the same chamber + submit date.
    // The id is also protected by the UNIQUE constraint on d2_issue.d2_batch_id.
    const final_batch_id = await generateNextFinalBatchId(
        chamber,
        parseDateOrNow(d2_start_date)
    );

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        for (const bobbin of bobbins) {
            // Insert into d2_issue under the generated FINAL batch id
            await client.query(
                `
                INSERT INTO d2_issue (
                    d2_batch_id, start_operator, d2_start_date, d2_start_time,
                    bobbin_fid, bobbin_no, chamber, process_hours, d2_type, logged_in_user, for_h2
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                `,
                [
                    final_batch_id,
                    start_operator,
                    d2_start_date,
                    d2_start_time,
                    bobbin.bobbin_fid,
                    bobbin.bobbin_no,
                    chamber,
                    process_hours,
                    bobbin.d2_type,
                    logged_in_user,
                    h2Set.has(bobbin.bobbin_no)   // for_h2
                ]
            );

            // Update bobbin_entries with the FINAL batch id
            await client.query(
                `UPDATE bobbin_entries SET d2_issue = true, d2_batch_id = $1 WHERE bobbin_no = $2`,
                [final_batch_id, bobbin.bobbin_no]
            );

            // Fetch material_code (+ product_type, fiber_length) for the stock_transfer row
            const beResult = await client.query(
                `SELECT material_code, product_type, fiber_length FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
                [bobbin.bobbin_no]
            );
            const beRow = beResult.rows[0] || {};
            // Use the bobbin's stored material_code (SMF.../COL...); fall back to
            // "SMF" + product_type for legacy bobbins whose column is still NULL.
            const material_code = beRow.material_code || `SMF${(beRow.product_type || "").toString().trim()}`;
            const fiber_length = beRow.fiber_length ?? null;

            // Queue a location-to-location (311) transfer in the unified
            // transactions table for the SAP posting scheduler.
            await client.query(
                `
                INSERT INTO transactions (
                    type, comp_material_code, plant, s_location, comp_batch,
                    receiving_plant, receiving_s_location, comp_quantity, uom,
                    ud_type, ud_required, status, created_at
                )
                VALUES ('LTL',$1,$2,$3,$4,$5,$6,$7,$8,$9,false,false,current_timestamp)
                `,
                [
                    material_code,   // SMF + product_type -> comp_material_code
                    1200,            // plant
                    1207,            // s_location
                    bobbin.bobbin_no,// comp_batch
                    1200,            // receiving_plant
                    "D2N2",          // receiving_s_location
                    fiber_length,    // comp_quantity
                    "KM",            // uom
                    "UD2",           // ud_type -> follow-up UD row uses UD2 (final_grade lookup)
                ]
            );
        }

        // Mark D2 chamber as occupied (the fiber is now physically processing)
        await client.query(
            `UPDATE d2_chamber SET is_active = false WHERE d2_chamber_no = $1`,
            [chamber]
        );

        // Clear the draft now that it has been promoted to a finished batch.
        await client.query(
            `DELETE FROM d2_issue_draft WHERE d2_batch_id = $1`,
            [draft_batch_id]
        );

        await client.query("COMMIT");

        return {
            success: true,
            d2_batch_id: final_batch_id,
            message: "D2 Issue submitted successfully."
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};

// ═══════════════════════════════════════════════════════════════
// D2 LATE ENTRY - Add bobbins to running batch
// ═══════════════════════════════════════════════════════════════

export const getRunningBatchesForLateEntryS = async () => {
    const query = `
        SELECT 
            i.d2_batch_id,
            i.chamber,
            i.start_operator,
            i.d2_start_date,
            i.d2_start_time,
            COUNT(DISTINCT i.bobbin_no) as total_bobbins,
            g.gas_issue_date,
            g.gas_issue_time,
            g.gas_concentration,
            g.created_at as gas_entry_time
        FROM d2_issue i
        INNER JOIN d2_gas_entry g ON g.d2_batch_id = i.d2_batch_id
        WHERE i.d2_end_date IS NULL
          AND i.d2_end_time IS NULL
        GROUP BY 
            i.d2_batch_id, 
            i.chamber, 
            i.start_operator,
            i.d2_start_date, 
            i.d2_start_time, 
            g.gas_issue_date,
            g.gas_issue_time,
            g.gas_concentration,
            g.created_at
        ORDER BY i.chamber, i.d2_batch_id;
    `;

    const result = await pool.query(query);
    return result.rows;
};

export const getBatchDetailsS = async (d2_batch_id) => {
    const query = `
        SELECT 
            i.bobbin_no,
            i.bobbin_fid,
            i.for_h2,
            i.d2_type,
            i.created_at,
            i.logged_in_user,
            b.fiber_type,
            b.fiber_color,
            q.temp_grade,
            q.final_grade
        FROM d2_issue i
        LEFT JOIN bobbin_entries b ON b.bobbin_no = i.bobbin_no
        LEFT JOIN qc_entry_temp q ON q.bobbin_no = i.bobbin_no
        WHERE i.d2_batch_id = $1
        ORDER BY i.created_at ASC;
    `;

    const result = await pool.query(query, [d2_batch_id]);
    return result.rows;
};

export const addBobbinsToRunningBatchS = async (payload, logged_in_user) => {
    const { d2_batch_id, chamber, bobbins } = payload;

    if (!d2_batch_id) {
        throw new Error("d2_batch_id is required.");
    }
    if (!Array.isArray(bobbins) || bobbins.length === 0) {
        throw new Error("At least one bobbin is required.");
    }

    // Step 1: Validate batch is still running and has gas entry
    const batchCheck = await pool.query(`
        SELECT 
            i.d2_batch_id, 
            i.start_operator, 
            i.d2_start_date, 
            i.d2_start_time,
            i.d2_type,
            g.d2_gas_id
        FROM d2_issue i
        INNER JOIN d2_gas_entry g ON g.d2_batch_id = i.d2_batch_id
        WHERE i.d2_batch_id = $1 
          AND i.d2_end_date IS NULL 
          AND i.d2_end_time IS NULL
        LIMIT 1
    `, [d2_batch_id]);

    if (batchCheck.rows.length === 0) {
        throw new Error("Batch not found, already completed, or gas entry not done yet.");
    }

    const batch = batchCheck.rows[0];
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        for (const bobbin of bobbins) {
            // Check duplicate in batch
            const dupCheck = await client.query(
                `SELECT 1 FROM d2_issue WHERE d2_batch_id = $1 AND bobbin_no = $2`,
                [d2_batch_id, bobbin.bobbin_no]
            );

            if (dupCheck.rows.length > 0) {
                throw new Error(`Bobbin ${bobbin.bobbin_no} already exists in this batch.`);
            }

            // Insert into d2_issue (SAME batch_id, SAME start info)
            await client.query(`
                INSERT INTO d2_issue (
                    d2_batch_id, 
                    start_operator, 
                    d2_start_date, 
                    d2_start_time,
                    bobbin_fid, 
                    bobbin_no, 
                    chamber, 
                    d2_type, 
                    for_h2, 
                    logged_in_user
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
            `, [
                d2_batch_id,              // SAME batch_id
                batch.start_operator,     // SAME operator
                batch.d2_start_date,      // SAME start date
                batch.d2_start_time,      // SAME start time
                bobbin.bobbin_fid,        // NEW bobbin
                bobbin.bobbin_no,         // NEW bobbin
                chamber,
                bobbin.d2_type || batch.d2_type,  // Use bobbin d2_type or batch default
                bobbin.for_h2 || false,
                logged_in_user            // Current user (audit)
            ]);

            // Update bobbin_entries
            await client.query(`
                UPDATE bobbin_entries 
                SET d2_issue = true, d2_batch_id = $1 
                WHERE bobbin_no = $2
            `, [d2_batch_id, bobbin.bobbin_no]);

            // Create stock transfer transaction
            const beResult = await client.query(
                `SELECT material_code, product_type, fiber_length FROM bobbin_entries WHERE bobbin_no = $1`,
                [bobbin.bobbin_no]
            );
            const beRow = beResult.rows[0] || {};
            // Stored material_code (SMF.../COL...); fall back to "SMF" + product_type for legacy NULLs.
            const material_code = beRow.material_code || `SMF${(beRow.product_type || "").toString().trim()}`;

            await client.query(`
                INSERT INTO transactions (
                    type, comp_material_code, plant, s_location, comp_batch,
                    receiving_plant, receiving_s_location, comp_quantity, uom,
                    ud_type, ud_required, status, created_at
                )
                VALUES ('LTL',$1,$2,$3,$4,$5,$6,$7,$8,$9,false,false,current_timestamp)
            `, [
                material_code,           // SMF + product_type
                1200,                    // plant
                1207,                    // s_location
                bobbin.bobbin_no,        // comp_batch
                1200,                    // receiving_plant
                "D2N2",                  // receiving_s_location
                beRow.fiber_length,      // comp_quantity
                "KM",                    // uom
                "UD2"                    // ud_type
            ]);
        }

        // Update total bobbin count in d2_gas_entry
        await client.query(`
            UPDATE d2_gas_entry 
            SET total_bobbins = (
                SELECT COUNT(*) FROM d2_issue WHERE d2_batch_id = $1
            )
            WHERE d2_batch_id = $1
        `, [d2_batch_id]);

        await client.query("COMMIT");

        return {
            success: true,
            message: `${bobbins.length} bobbin(s) added to batch ${d2_batch_id}`,
            d2_batch_id,
            bobbins_added: bobbins.length
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};
