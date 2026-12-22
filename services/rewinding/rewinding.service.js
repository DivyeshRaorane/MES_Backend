import pool from "../../db/postgres.js";
import { insertSapTransaction } from "../sap_integrate/sap_transaction/sap_transaction_insert.service.js";

/** A rule was not met: nothing was changed. The controller answers 400. */
const validationError = (message) => {
    const err = new Error(message);
    err.code = "VALIDATION";
    return err;
};

const round3 = (v) => Number(Number(v).toFixed(3));

/**
 * Serializes everything that creates the fg_rewind row of a bobbin (this scan,
 * and the QC flaw-rewind in qc_entry.service.js use the same key), so two
 * requests at the same time can never create two fg_rewind rows.
 * Released automatically at COMMIT / ROLLBACK.
 */
export const lockFgRewindKey = (client, bobbinNo) =>
    client.query(`SELECT pg_advisory_xact_lock(hashtext('fg_rewind:' || $1))`, [bobbinNo]);

/**
 * Parse one "Cut from ..." part of a QC / FG / PT remark into an instruction.
 * Formats written by the screens:
 *   Cut from 10 km to 20 km (h1310)           FG rejection / QC
 *   Cut from 10 km to 20 km                   no remark
 *   Cut from 10 km to 20(remark:)             QC grade remark
 *   Cut from  38.4 km to 39.0 ("Flaw Missed") PT (double space, quotes)
 */
const CUT_RE = /Cut\s+from\s+([\d.]+)\s*(?:km)?\s+to\s+([\d.]+)\s*(?:km)?\s*(?:\(([^)]*)\))?/i;
export const parseCutInstruction = (part) => {
    const m = String(part || "").match(CUT_RE);
    if (!m) return null;
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    if (!Number.isFinite(p1) || !Number.isFinite(p2)) return null;
    const instruction = (m[3] || "")
        .replace(/["“”]/g, "")
        .replace(/:\s*$/, "")
        .trim();
    return { p1, p2, instruction: instruction || null };
};

export const scanForRewindingS = async (bobbin_no) => {
    const bobbinNo = String(bobbin_no || "").trim();
    if (!bobbinNo) return { success: false, message: "Bobbin No is required." };

    let fgRewind;
    let remark = null;

    // Create the rewind record (first scan) in one transaction, under the
    // fg_rewind lock of this bobbin.
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await lockFgRewindKey(client, bobbinNo);

        const existing = (await client.query(
            `SELECT * FROM fg_rewind WHERE bobbin_no = $1 ORDER BY fg_rewind_id`,
            [bobbinNo]
        )).rows;
        if (existing.length > 1) {
            await client.query("ROLLBACK");
            return {
                success: false,
                message: `This bobbin has ${existing.length} rewinding records. Please contact admin to fix the data.`,
            };
        }
        fgRewind = existing[0];

        if (fgRewind && fgRewind.is_rew_done === true) {
            await client.query("ROLLBACK");
            return { success: false, message: "Rewinding has already been completed for this bobbin." };
        }

        if (!fgRewind) {
            const bobbin = (await client.query(`SELECT * FROM bobbin_entries WHERE bobbin_no = $1`, [bobbinNo])).rows[0];
            if (!bobbin) {
                await client.query("ROLLBACK");
                return { success: false, message: "Bobbin not found." };
            }

            // final_grade = REW from qc_entry (or qc_entry_temp)
            let finalGrade = null;
            const qcEntry = (await client.query(`SELECT final_grade, remark FROM qc_entry WHERE bobbin_no = $1`, [bobbinNo])).rows[0];
            if (qcEntry?.final_grade) {
                finalGrade = qcEntry.final_grade;
                remark = qcEntry.remark;
            } else {
                const qcTemp = (await client.query(`SELECT final_grade, remark FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbinNo])).rows[0];
                if (qcTemp?.final_grade) {
                    finalGrade = qcTemp.final_grade;
                    remark = qcTemp.remark;
                }
            }

            if (finalGrade !== "REW") {
                await client.query("ROLLBACK");
                return { success: false, message: "This bobbin is not marked for rewinding." };
            }

            const rewType = remark && /Cut\s+from/i.test(remark) ? "CUT" : "REWINDING";

            fgRewind = (await client.query(
                `INSERT INTO fg_rewind (bobbin_no, bobbin_fid, total_length, balance_length, rewinding_type, last_child_fid, count)
                 VALUES ($1, $2, $3, $3, $4, NULL, 0) RETURNING *`,
                [bobbinNo, bobbin.fid, bobbin.fiber_length, rewType]
            )).rows[0];

            // remark -> rewind_instr rows (CUT)
            if (remark && rewType === "CUT") {
                const parts = remark.split(",").map((s) => s.trim()).filter(Boolean);
                for (const part of parts) {
                    const cut = parseCutInstruction(part);
                    if (cut) {
                        await client.query(
                            `INSERT INTO rewind_instr (bobbin_no, p1, p2, instruction, is_done, logged_in_user)
                             VALUES ($1, $2, $3, $4, FALSE, 'system')`,
                            [bobbinNo, cut.p1, cut.p2, cut.instruction]
                        );
                    }
                }
            }
        }

        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }

    // remark for reference (existing record)
    if (remark === null) {
        const qcEntry = (await pool.query(`SELECT remark FROM qc_entry WHERE bobbin_no = $1`, [bobbinNo])).rows[0];
        if (qcEntry?.remark) remark = qcEntry.remark;
        else {
            const qcTemp = (await pool.query(`SELECT remark FROM qc_entry_temp WHERE bobbin_no = $1`, [bobbinNo])).rows[0];
            if (qcTemp?.remark) remark = qcTemp.remark;
        }
    }

    const instructions = (await pool.query(
        `SELECT * FROM rewind_instr WHERE bobbin_no = $1 AND is_done = FALSE ORDER BY rewind_instr_id ASC`,
        [bobbinNo]
    )).rows;

    const history = (await pool.query(
        `SELECT * FROM rewinding_entry WHERE parent_bobbin_no = $1 ORDER BY created_at ASC`,
        [bobbinNo]
    )).rows;

    const bobbin = (await pool.query(
        `SELECT bobbin_no, fid, fiber_length, fiber_color, fiber_type, spool_id, spool_fid,
                preform_id, tower_no, product_type, preform_type, operator
         FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
        [bobbinNo]
    )).rows[0];

    return {
        success: true,
        data: {
            bobbin,
            balance_length: fgRewind.balance_length,
            rew_record: {
                fg_rewind_id: fgRewind.fg_rewind_id,
                remark: remark || null,
                balance_length: fgRewind.balance_length,
                rewinding_type: fgRewind.rewinding_type,
                last_child_fid: fgRewind.last_child_fid,
                count: fgRewind.count,
            },
            instructions,
            history,
        },
    };
};

// If the leftover balance after a real rewinding entry is <= this value (in KM),
// the remaining length is automatically scrapped so the bobbin is fully closed.
const AUTO_SCRAP_THRESHOLD = 2.1;

/**
 * Next child FID: parent FID + 'A' for the first child, then the last child's
 * letter + 1 (same rule the rewinding screen shows).
 */
const nextChildFid = (parentFid, lastChildFid, count) => {
    if (!lastChildFid || Number(count) === 0) return `${parentFid}A`;
    const lastChar = lastChildFid.slice(-1).toUpperCase();
    if (lastChar < "A" || lastChar > "Y") {
        throw validationError(
            `No next FID letter after ${lastChildFid}. A parent can have at most 26 child bobbins (A to Z).`
        );
    }
    return lastChildFid.slice(0, -1) + String.fromCharCode(lastChar.charCodeAt(0) + 1);
};

export const saveRewindingS = async (payload) => {
    const {
        bobbin_no, parent_bobbin_no, fiber_length, is_scrap,
        generated_fid, machine_no, rew_reason, rew_type,
        bobbin_type, operator, bobbin_color, remark,
        selected_instructions, logged_in_user
    } = payload || {};

    // ── input checks (nothing is touched yet) ──
    const isScrap = is_scrap === true || String(is_scrap).toLowerCase() === "true";
    const childBobbinNo = isScrap ? "" : String(bobbin_no || "").trim().toUpperCase();
    const trackBobbin = String(parent_bobbin_no || "").trim() || (isScrap ? String(bobbin_no || "").trim() : "");

    if (!trackBobbin) throw validationError("Parent bobbin no is required.");
    if (!isScrap) {
        if (!childBobbinNo) throw validationError("Bobbin No is required for a rewinding entry (only a scrap has none).");
        if (childBobbinNo.length > 20) throw validationError("Bobbin No must be at most 20 characters.");
        if (childBobbinNo === trackBobbin.toUpperCase()) {
            throw validationError("The new bobbin no cannot be the same as the parent bobbin no.");
        }
    }

    const lengthNum = Number(fiber_length);
    if (fiber_length === "" || fiber_length === null || fiber_length === undefined || !Number.isFinite(lengthNum)) {
        throw validationError("Rewind length must be a number.");
    }
    const length = round3(lengthNum);
    if (length <= 0) throw validationError("Rewind length must be greater than 0.");

    const instrIds = Array.isArray(selected_instructions)
        ? selected_instructions.map(Number).filter((n) => Number.isInteger(n) && n > 0)
        : [];

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // Step 1: lock the parent's rewind record (no other entry on it meanwhile)
        const fgResult = await client.query(
            `SELECT fg_rewind_id, bobbin_fid, balance_length, is_rew_done, last_child_fid, count
               FROM fg_rewind
              WHERE bobbin_no = $1
              FOR UPDATE`,
            [trackBobbin]
        );

        if (fgResult.rows.length === 0) {
            throw validationError("Rewinding request not found.");
        }
        if (fgResult.rows.length > 1) {
            throw validationError(
                `This bobbin has ${fgResult.rows.length} rewinding records. Please contact admin to fix the data.`
            );
        }
        const rew = fgResult.rows[0];

        if (rew.is_rew_done === true) {
            throw validationError("Rewinding has already been completed for this bobbin.");
        }

        const available = round3(Number(rew.balance_length) || 0);
        if (available <= 0) {
            throw validationError("Balance length is already 0. No further rewinding allowed.");
        }

        let remaining = round3(available - length);
        if (remaining < 0) {
            throw validationError(`Entered length (${length} km) exceeds available balance length (${available} km).`);
        }

        // Step 2: parent data (also needed for the SAP material code)
        const parentData = await client.query(
            `SELECT fid, spool_id, tower_no, preform_id, fiber_type, spool_fid, preform_type,
                    product_type, pt_machine_no, fiber_color, drawn_length, drawn_date, pt_date,
                    preform_vendor_id, is_d2, material_code
               FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
            [trackBobbin]
        );
        const parent = parentData.rows[0] || null;

        // Material code for this rewind: reuse the parent bobbin's stored
        // material_code so the child row AND its SAP transaction stay identical
        // to the parent (PT-origin "SMF...", colour-origin "COL...", etc.).
        // No "SMF" fallback on purpose: a parent with no material_code yields
        // NULL, so a good entry fails loudly in insertSapTransaction rather than
        // silently stamping the wrong (SMF) code.
        const materialCode = parent?.material_code || null;

        // Step 3: good entry -> FID made here (under the lock), checks on the child
        let newFid = null;
        if (!isScrap) {
            if (!parent) throw validationError(`Parent bobbin ${trackBobbin} not found in bobbin entries.`);

            const parentFid = String(rew.bobbin_fid || parent.fid || "").trim();
            if (!parentFid) throw validationError("Parent FID not found. Cannot generate the new FID.");

            newFid = nextChildFid(parentFid, rew.last_child_fid, rew.count);

            // the screen shows the FID it expects: if it differs, the screen is stale
            const screenFid = String(generated_fid || "").trim();
            if (screenFid && screenFid !== newFid) {
                throw validationError(
                    `Another entry was saved for this bobbin meanwhile (next FID is ${newFid}, not ${screenFid}). ` +
                        `Please scan the bobbin again.`
                );
            }

            const fidCheck = await client.query(`SELECT 1 FROM bobbin_entries WHERE fid = $1 LIMIT 1`, [newFid]);
            if (fidCheck.rows.length > 0) throw validationError(`FID ${newFid} already exists.`);

            const dupCheck = await client.query(`SELECT 1 FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`, [childBobbinNo]);
            if (dupCheck.rows.length > 0) throw validationError("This bobbin_no already exists in bobbin entries.");
        }

        // Master parent (the original PT-made bobbin at the root of the chain),
        // for tracing across repeated rewinding / colouring. If this parent was
        // itself produced by an earlier rewind/colour entry, inherit that row's
        // master; otherwise the parent is the PT-origin bobbin and is the master.
        const masterParentResult = await client.query(
            `SELECT master_parent_bobbin_no
               FROM (
                    SELECT master_parent_bobbin_no, created_at
                      FROM rewinding_entry
                     WHERE bobbin_no = $1 AND COALESCE(is_scrap, false) = false AND bobbin_no <> ''
                    UNION ALL
                    SELECT master_parent_bobbin_no, created_at
                      FROM coloring_entry
                     WHERE bobbin_no = $1 AND COALESCE(is_scrap, false) = false AND bobbin_no <> ''
               ) t
              WHERE master_parent_bobbin_no IS NOT NULL
              ORDER BY created_at ASC
              LIMIT 1`,
            [trackBobbin]
        );
        const masterParentBobbinNo = masterParentResult.rows[0]?.master_parent_bobbin_no || trackBobbin;

        // Step 4: rewinding_entry (a scrap has no bobbin_no and no FID)
        await client.query(
            `INSERT INTO rewinding_entry (
                parent_bobbin_no, bobbin_no, fiber_length, is_scrap, fid,
                machine_no, rew_reason, rew_type, bobbin_type, operator,
                bobbin_colour, remark, logged_in_user, master_parent_bobbin_no
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
            [trackBobbin, childBobbinNo, length, isScrap,
             newFid, machine_no, rew_reason, rew_type,
             bobbin_type, operator, bobbin_color, remark, logged_in_user, masterParentBobbinNo]
        );

        // Step 5: fg_rewind
        const isDone = remaining <= 0;
        if (!isScrap) {
            await client.query(
                `UPDATE fg_rewind SET
                    balance_length = balance_length - $2,
                    count = count + 1,
                    last_child_fid = $3,
                    is_rew_done = $4
                 WHERE fg_rewind_id = $1`,
                [rew.fg_rewind_id, length, newFid, isDone]
            );
        } else {
            await client.query(
                `UPDATE fg_rewind SET balance_length = balance_length - $2, is_rew_done = $3 WHERE fg_rewind_id = $1`,
                [rew.fg_rewind_id, length, isDone]
            );
        }

        if (isDone) {
            await client.query(`UPDATE qc_entry SET is_rew_done = true WHERE bobbin_no = $1`, [trackBobbin]);
            await client.query(`UPDATE qc_entry_temp SET is_rew_done = true WHERE bobbin_no = $1`, [trackBobbin]);
        }

        // Step 6: child bobbin (material_code inherited from the parent, computed above)
        if (!isScrap) {
            await client.query(
                `INSERT INTO bobbin_entries (
                    bobbin_no, fid, fiber_length, fiber_color, operator, logged_in_user,
                    spool_id, tower_no, preform_id, fiber_type, spool_fid, preform_type,
                    product_type, pt_machine_no, drawn_length, drawn_date, pt_date,preform_vendor_id, is_d2,
                    material_code
                ) VALUES ($1,$2,$3::numeric,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
                [
                    childBobbinNo, newFid, length,
                    parent.fiber_color, operator, logged_in_user,
                    parent.spool_id, parent.tower_no, parent.preform_id,
                    parent.fiber_type, parent.spool_fid, parent.preform_type,
                    parent.product_type, parent.pt_machine_no,
                    parent.drawn_length, parent.drawn_date, parent.pt_date, parent.preform_vendor_id,
                    parent.is_d2 || false,
                    materialCode
                ]
            );
        }

        // Step 7: selected instructions done (only this parent's)
        if (instrIds.length > 0) {
            await client.query(
                `UPDATE rewind_instr SET is_done = TRUE WHERE rewind_instr_id = ANY($1::int[]) AND bobbin_no = $2`,
                [instrIds, trackBobbin]
            );
        }

        //-------------------------
        // SAP Transaction Insert (FG + component)
        //   good entry -> fg = good  (type FG):    fg_batch = child,  comp_batch = parent
        //   scrap      -> fg = scrap (type SCRAP): fg_batch = parent, comp_batch = parent
        // Material code (FG and component) = the parent bobbin's material_code
        // (the same value stored on the child above), so MES and SAP agree.
        // Reuses the SAME client so it stays in this transaction.
        //-------------------------
        const sapFgMaterialCode = materialCode;
        const sapCompMaterialCode = materialCode;

        await insertSapTransaction({
            fg: isScrap ? "scrap" : "good",
            operation: 10,
            conf_qty: length,
            fg_batch: isScrap ? trackBobbin : childBobbinNo,
            fg_material_code: sapFgMaterialCode,
            comp_material_code: sapCompMaterialCode,
            plant: 1200,
            s_location: 1207,
            comp_batch: trackBobbin,
            comp_quantity: length,
            ud_required: true,
            order_type: "ZOFR"
        }, client);

        //-------------------------
        // Auto-scrap leftover balance (<= AUTO_SCRAP_THRESHOLD km) so the parent
        // is fully closed. Same as a manual scrap: no bobbin_no, no FID.
        //-------------------------
        if (remaining > 0 && remaining <= AUTO_SCRAP_THRESHOLD) {
            const autoScrapLength = remaining;

            await client.query(
                `INSERT INTO rewinding_entry (
                    parent_bobbin_no, bobbin_no, fiber_length, is_scrap, fid,
                    machine_no, rew_reason, rew_type, bobbin_type, operator,
                    bobbin_colour, remark, logged_in_user, master_parent_bobbin_no
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
                [trackBobbin, "", autoScrapLength, true,
                 null, machine_no, rew_reason, rew_type,
                 bobbin_type, operator, bobbin_color,
                 `Auto scrap of leftover balance (<= ${AUTO_SCRAP_THRESHOLD} KM)`,
                 logged_in_user, masterParentBobbinNo]
            );

            await client.query(
                `UPDATE fg_rewind SET balance_length = balance_length - $2, is_rew_done = true WHERE fg_rewind_id = $1`,
                [rew.fg_rewind_id, autoScrapLength]
            );

            await client.query(`UPDATE qc_entry SET is_rew_done = true WHERE bobbin_no = $1`, [trackBobbin]);
            await client.query(`UPDATE qc_entry_temp SET is_rew_done = true WHERE bobbin_no = $1`, [trackBobbin]);

            await insertSapTransaction({
                fg: "scrap",
                operation: 10,
                conf_qty: autoScrapLength,
                fg_batch: trackBobbin,
                fg_material_code: sapFgMaterialCode,
                comp_material_code: sapCompMaterialCode,
                plant: 1200,
                s_location: 1207,
                comp_batch: trackBobbin,
                comp_quantity: autoScrapLength,
                ud_required: true,
                order_type: "ZOFR"
            }, client);

            remaining = 0;
        }

        //-------------------------
        // Inherit parent bobbin lock: a new child of a locked parent is locked
        // with the parent's lock_reason.
        //-------------------------
        let bobbinLock = { rows: [] };
        if (!isScrap) {
            bobbinLock = await client.query(
                `
                UPDATE bobbin_entries child
                SET lock = TRUE,
                    lock_reason = parent.lock_reason
                FROM bobbin_entries parent
                WHERE child.bobbin_no = $1
                  AND parent.bobbin_no = $2
                  AND child.bobbin_no <> parent.bobbin_no
                  AND parent.lock = TRUE
                RETURNING child.lock_reason
                `,
                [childBobbinNo, trackBobbin]
            );
        }
        const bobbinLocked = bobbinLock.rows.length > 0;

        await client.query("COMMIT");

        const updatedFg = (await pool.query(`SELECT balance_length FROM fg_rewind WHERE bobbin_no = $1`, [trackBobbin])).rows[0];
        const updatedInstructions = (await pool.query(
            `SELECT * FROM rewind_instr WHERE bobbin_no = $1 AND is_done = FALSE ORDER BY rewind_instr_id ASC`,
            [trackBobbin]
        )).rows;
        const updatedHistory = (await pool.query(
            `SELECT * FROM rewinding_entry WHERE parent_bobbin_no = $1 ORDER BY created_at ASC`,
            [trackBobbin]
        )).rows;

        const msg = remaining > 0
            ? `Rewinding entry saved. ${remaining.toFixed(3)} KM still pending.`
            : `Rewinding entry saved. Rewinding complete.`;

        return {
            success: true,
            message: msg,
            data: {
                fid: newFid,
                balance_length: updatedFg?.balance_length,
                instructions: updatedInstructions,
                history: updatedHistory,
                bobbin_locked: bobbinLocked,
                lock_reason: bobbinLocked ? bobbinLock.rows[0].lock_reason : null
            }
        };

    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};
