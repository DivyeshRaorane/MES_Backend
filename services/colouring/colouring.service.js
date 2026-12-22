import pool from "../../db/postgres.js";
import { insertSapTransaction } from "../sap_integrate/sap_transaction/sap_transaction_insert.service.js";

/** A rule was not met: nothing was changed. The controller answers 400. */
const validationError = (message) => {
    const err = new Error(message);
    err.code = "VALIDATION";
    return err;
};

const round3 = (v) => Number(Number(v).toFixed(3));

// Sampling rule: at most SAMPLE_INTERVAL consecutive non-sample good bobbins are
// allowed per (current_color + machine_no) group. The next one (the 16th) must be
// marked as a sample. A group with no sample yet forces its first bobbin to be one.
const SAMPLE_INTERVAL = 15;

/**
 * How many good bobbins have been coloured since the last SAMPLE bobbin, within a
 * (current_color + machine_no) group. Counts only good entries (not scrap, real
 * bobbin_no). `executor` is a pool or an in-transaction client.
 *   - no sample yet in the group -> sample_required = true (first must be a sample)
 *   - otherwise                  -> sample_required = (count since last sample >= SAMPLE_INTERVAL)
 */
const bobbinsSinceLastSample = async (executor, currentColor, machineNo) => {
    const lastSample = await executor.query(
        `SELECT colouring_id
           FROM coloring_entry
          WHERE COALESCE(is_sample, false) = true
            AND current_color = $1
            AND machine_no = $2
            AND COALESCE(is_scrap, false) = false
            AND bobbin_no IS NOT NULL
            AND bobbin_no <> ''
          ORDER BY colouring_id DESC
          LIMIT 1`,
        [currentColor, machineNo]
    );

    if (lastSample.rows.length === 0) {
        return { bobbins_since_sample: null, last_sample_colouring_id: null, sample_required: true };
    }

    const lastSampleId = lastSample.rows[0].colouring_id;
    const countRes = await executor.query(
        `SELECT COUNT(*)::int AS n
           FROM coloring_entry
          WHERE current_color = $1
            AND machine_no = $2
            AND colouring_id > $3
            AND COALESCE(is_scrap, false) = false
            AND bobbin_no IS NOT NULL
            AND bobbin_no <> ''`,
        [currentColor, machineNo, lastSampleId]
    );
    const n = countRes.rows[0].n;
    return { bobbins_since_sample: n, last_sample_colouring_id: lastSampleId, sample_required: n >= SAMPLE_INTERVAL };
};

/**
 * Pre-submit check for the colouring screen: tells the UI whether the bobbin about
 * to be saved must be marked as a sample (for its current_color + machine_no).
 */
export const colourSampleCheckS = async (current_color, machine_no) => {
    const currentColor = String(current_color || "").trim();
    const machineNo = machine_no === "" || machine_no === null || machine_no === undefined ? null : Number(machine_no);
    if (!currentColor || machineNo === null || !Number.isInteger(machineNo)) {
        return { success: false, message: "current_color and a valid machine_no are required." };
    }
    const info = await bobbinsSinceLastSample(pool, currentColor, machineNo);
    return {
        success: true,
        sample_required: info.sample_required,
        bobbins_since_sample: info.bobbins_since_sample,
        no_prior_sample: info.last_sample_colouring_id === null,
        interval: SAMPLE_INTERVAL,
    };
};

export const scanForColouringS = async (bobbin_no) => {
    // Find pending fg_color record
    const fgResult = await pool.query(
        `SELECT * FROM fg_color WHERE bobbin_no = $1 AND is_done = FALSE LIMIT 1`,
        [bobbin_no]
    );

    if (fgResult.rows.length === 0) {
        return { success: false, message: "No pending colouring request found for this bobbin." };
    }

    // Get colouring history
    const historyResult = await pool.query(
        `SELECT * FROM coloring_entry WHERE parent_bobbin_no = $1 ORDER BY created_at DESC`,
        [bobbin_no]
    );

    return {
        success: true,
        data: {
            fg_color: fgResult.rows[0],
            history: historyResult.rows
        }
    };
};

// If the leftover balance after a real colouring entry is <= this value (in KM),
// the remaining length is automatically scrapped so the bobbin is fully closed.
const AUTO_SCRAP_THRESHOLD = 2.1;

/**
 * Next child FID: parent FID + 'CA' for the first coloured child, then the last
 * child's letter + 1 (CB, CC ... CZ), same rule the colouring screen shows.
 */
const nextColourFid = (parentFid, lastChildFid, count) => {
    if (!lastChildFid || Number(count) === 0) return `${parentFid}CA`;
    const lastChar = lastChildFid.slice(-1).toUpperCase();
    if (lastChar < "A" || lastChar > "Y") {
        throw validationError(
            `No next FID letter after ${lastChildFid}. A bobbin can have at most 26 coloured child bobbins (CA to CZ).`
        );
    }
    return lastChildFid.slice(0, -1) + String.fromCharCode(lastChar.charCodeAt(0) + 1);
};

export const saveColouringS = async (payload) => {
    const {
        bobbin_no, parent_bobbin_no, fg_color_id, original_color, require_color,
        color_batch_code, fiber_length, is_scrap, machine_no,
        die_change, generated_fid, bobbin_type, operator,
        bobbin_color, remark, logged_in_user, is_sample
    } = payload || {};

    // ── Input checks (nothing touched yet) ──
    // good vs scrap is decided by is_scrap, never by whether a FID was sent
    const isScrap = is_scrap === true || is_scrap === "true";
    // a scrap is never a sample
    const isSample = !isScrap && (is_sample === true || is_sample === "true");

    if (!fg_color_id) throw validationError("Colouring request id is missing. Please scan the bobbin again.");

    const childBobbinNo = isScrap ? "" : String(bobbin_no || "").trim().toUpperCase();
    if (!isScrap) {
        if (!childBobbinNo) throw validationError("Bobbin No is required for a colour entry (only a scrap has none).");
        if (childBobbinNo.length > 20) throw validationError("Bobbin No must be at most 20 characters.");
    }

    const lengthNum = Number(fiber_length);
    if (fiber_length === "" || fiber_length === null || fiber_length === undefined || !Number.isFinite(lengthNum)) {
        throw validationError("Length must be a number.");
    }
    const length = round3(lengthNum);
    if (length <= 0) throw validationError("Length must be greater than 0.");

    const machineNo = machine_no === "" || machine_no === null || machine_no === undefined ? null : Number(machine_no);
    if (machineNo !== null && !Number.isInteger(machineNo)) throw validationError("Machine no is not valid.");

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // Step 1: lock the colouring request, so two saves at the same time run one after the other
        const fgResult = await client.query(
            `SELECT fg_color_id, bobbin_no, balance_length, total_length, last_child_fid, count, bobbin_fid, is_done
               FROM fg_color WHERE fg_color_id = $1 FOR UPDATE`,
            [fg_color_id]
        );
        if (fgResult.rows.length === 0) throw validationError("Colouring request not found.");

        const fg = fgResult.rows[0];
        if (fg.is_done === true) throw validationError("Colouring has already been completed for this bobbin.");

        // the parent is the bobbin of the request, not whatever the screen sent
        const parentBobbinNo = String(fg.bobbin_no || "").trim();
        if (parent_bobbin_no && String(parent_bobbin_no).trim() !== parentBobbinNo) {
            throw validationError(
                `This colouring request belongs to bobbin ${parentBobbinNo}, not ${parent_bobbin_no}. Please scan the bobbin again.`
            );
        }
        if (!isScrap && childBobbinNo === parentBobbinNo) {
            throw validationError("The new bobbin no cannot be the same as the parent bobbin no.");
        }

        const available = round3(fg.balance_length !== null ? Number(fg.balance_length) : Number(fg.total_length));
        if (available <= 0) throw validationError("Balance length is already 0. No further colouring allowed.");

        let remaining = round3(available - length);
        if (remaining < 0) {
            throw validationError(`Entered length (${length} km) exceeds available balance length (${available} km).`);
        }

        // Step 2: parent data (child bobbin + SAP material code)
        const parentResult = await client.query(
            `SELECT fid, spool_id, tower_no, preform_id, fiber_type, spool_fid, preform_type,
                    product_type, pt_machine_no, drawn_length, drawn_date, pt_date, preform_vendor_id, is_d2,
                    material_code
               FROM bobbin_entries WHERE bobbin_no = $1 LIMIT 1`,
            [parentBobbinNo]
        );
        const parent = parentResult.rows[0] || null;

        // Step 3: good entry -> FID made here (under the lock), checks on the child
        let newFid = null;
        if (!isScrap) {
            if (!parent) throw validationError(`Parent bobbin ${parentBobbinNo} not found in bobbin entries.`);

            const parentFid = String(fg.bobbin_fid || parent.fid || "").trim();
            if (!parentFid) throw validationError("Parent FID not found. Cannot generate the new FID.");

            newFid = nextColourFid(parentFid, fg.last_child_fid, fg.count);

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
            if (dupCheck.rows.length > 0) throw validationError(`Bobbin no ${childBobbinNo} already exists in bobbin entries.`);
        }

        // Step 4: SAP material codes (checked before anything is written)
        //   comp_material_code = the parent bobbin's stored material_code
        //   fg_material_code   = col_material_code where product = product_type AND color = require_color
        //                        (this coloured code is also stored on the child bobbin)
        const sapProductType = parent?.product_type ? String(parent.product_type).trim() : null;
        let sapFgMaterialCode = null;
        let sapCompMaterialCode = null;
        if (sapProductType) {
            // Component = the parent bobbin being consumed: use its stored
            // material_code directly (not a recomputed "SMF" + product_type), so a
            // coloured or otherwise non-SMF parent is still represented correctly.
            sapCompMaterialCode = parent.material_code || null;
            const sapFgMatResult = await client.query(
                `SELECT material_code FROM col_material_code WHERE product = $1 AND color = $2 LIMIT 1`,
                [sapProductType, require_color]
            );
            sapFgMaterialCode = sapFgMatResult.rows[0]?.material_code || null;
        }
        if (!isScrap && !sapFgMaterialCode) {
            throw validationError(
                `No coloured material code found in Colour Material Code master for product ${sapProductType || "(unknown)"} ` +
                    `and colour ${require_color || "(none)"}. Please add it first.`
            );
        }

        // Step 4.9: Sampling rule — a good bobbin that is NOT marked as a sample is
        // blocked when its (current_color + machine_no) group requires one: no sample
        // yet (first must be a sample), or SAMPLE_INTERVAL good bobbins already since
        // the last sample (this would be the 16th). Checked inside the transaction so
        // nothing is written when it fails.
        if (!isScrap && !isSample && machineNo !== null) {
            const sampleInfo = await bobbinsSinceLastSample(client, require_color, machineNo);
            if (sampleInfo.sample_required) {
                throw validationError(
                    sampleInfo.last_sample_colouring_id === null
                        ? `This is the first bobbin for colour ${require_color} on machine ${machineNo}. Please mark it as a sample and test Colour Dia.`
                        : `This is bobbin #${sampleInfo.bobbins_since_sample + 1} after the last sample for colour ${require_color} on machine ${machineNo}. Please mark this bobbin as a sample and test Colour Dia.`
                );
            }
        }

        // Master parent (the original PT-made bobbin at the root of the chain),
        // for tracing across repeated colouring / rewinding. If this parent was
        // itself produced by an earlier colour/rewind entry, inherit that row's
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
            [parentBobbinNo]
        );
        const masterParentBobbinNo = masterParentResult.rows[0]?.master_parent_bobbin_no || parentBobbinNo;

        // Step 5: coloring_entry (a scrap has no bobbin_no and no FID)
        await client.query(
            `INSERT INTO coloring_entry (
                bobbin_no, parent_bobbin_no, original_color, current_color, color_batch_code,
                fiber_length, is_scrap, machine_no, fid,
                bobbin_type, operator, bobbin_color, remark, logged_in_user, die_change, is_sample, master_parent_bobbin_no
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
            [childBobbinNo, parentBobbinNo, original_color, require_color, color_batch_code,
             length, isScrap, machineNo, newFid,
             bobbin_type, operator, bobbin_color, remark, logged_in_user, die_change || null, isSample, masterParentBobbinNo]
        );

        // Step 6: fg_color
        await client.query(
            `UPDATE fg_color SET
                balance_length = $1,
                is_done = $2,
                last_child_fid = CASE WHEN $3::text IS NOT NULL THEN $3 ELSE last_child_fid END,
                count = CASE WHEN $3::text IS NOT NULL THEN count + 1 ELSE count END
             WHERE fg_color_id = $4`,
            [remaining, remaining === 0, newFid, fg.fg_color_id]
        );

        // Step 7: child bobbin (good entry only; parent existence checked above)
        if (!isScrap) {
            await client.query(
                `INSERT INTO bobbin_entries (
                    bobbin_no, fid, fiber_length, fiber_color, operator, logged_in_user,
                    spool_id, tower_no, preform_id, fiber_type, spool_fid, preform_type,
                    product_type, pt_machine_no, drawn_length, drawn_date, pt_date, preform_vendor_id, is_d2,
                    material_code
                ) VALUES ($1,$2,$3::numeric,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
                [
                    childBobbinNo, newFid, length, require_color, operator, logged_in_user,
                    parent.spool_id, parent.tower_no, parent.preform_id, parent.fiber_type,
                    parent.spool_fid, parent.preform_type, parent.product_type, parent.pt_machine_no,
                    parent.drawn_length, parent.drawn_date, parent.pt_date, parent.preform_vendor_id,
                    parent.is_d2 || false,
                    sapFgMaterialCode
                ]
            );
        }

        //-------------------------
        // SAP Transaction Insert (same client -> same transaction)
        //   good  -> type FG    fg_batch = child bobbin
        //   scrap -> type SCRAP fg_batch = parent bobbin
        //   comp_batch = parent bobbin (the component consumed)
        //-------------------------
        await insertSapTransaction({
            fg: isScrap ? "scrap" : "good",
            operation: 10,
            conf_qty: length,
            fg_batch: isScrap ? parentBobbinNo : childBobbinNo,
            fg_material_code: sapFgMaterialCode,
            comp_material_code: sapCompMaterialCode,
            plant: 1200,
            s_location: 1204,
            comp_batch: parentBobbinNo,
            comp_quantity: length,
            ud_required: true,
            fg_location: 1207,
            order_type: "ZSFG"
        }, client);

        //-------------------------
        // Auto-scrap leftover balance
        //   If a positive balance <= AUTO_SCRAP_THRESHOLD (2.1 KM) remains, scrap it
        //   so the bobbin is fully closed. Saved like a manual scrap: no bobbin_no,
        //   no FID, and a SCRAP SAP transaction.
        //-------------------------
        if (remaining > 0 && remaining <= AUTO_SCRAP_THRESHOLD) {
            const autoScrapLength = remaining;

            await client.query(
                `INSERT INTO coloring_entry (
                    bobbin_no, parent_bobbin_no, original_color, current_color, color_batch_code,
                    fiber_length, is_scrap, machine_no, fid,
                    bobbin_type, operator, bobbin_color, remark, logged_in_user, die_change, master_parent_bobbin_no
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
                ["", parentBobbinNo, original_color, require_color, color_batch_code,
                 autoScrapLength, true, machineNo, null,
                 bobbin_type, operator, bobbin_color,
                 `Auto scrap of leftover balance (<= ${AUTO_SCRAP_THRESHOLD} KM)`,
                 logged_in_user, null, masterParentBobbinNo]
            );

            await client.query(
                `UPDATE fg_color SET balance_length = 0, is_done = true WHERE fg_color_id = $1`,
                [fg.fg_color_id]
            );

            await insertSapTransaction({
                fg: "scrap",
                operation: 10,
                conf_qty: autoScrapLength,
                fg_batch: parentBobbinNo,
                fg_material_code: sapFgMaterialCode,
                comp_material_code: sapCompMaterialCode,
                plant: 1200,
                s_location: 1204,
                comp_batch: parentBobbinNo,
                comp_quantity: autoScrapLength,
                ud_required: true,
                fg_location: 1207,
                order_type: "ZSFG"
            }, client);

            remaining = 0;
        }

        //-------------------------
        // Inherit parent bobbin lock: if the parent is locked, lock the new child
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
                [childBobbinNo, parentBobbinNo]
            );
        }
        const bobbinLocked = bobbinLock.rows.length > 0;

        await client.query("COMMIT");

        // Get updated history
        const historyResult = await pool.query(
            `SELECT * FROM coloring_entry WHERE parent_bobbin_no = $1 ORDER BY created_at DESC`,
            [parentBobbinNo]
        );

        const msg = remaining > 0
            ? `Colour Entry saved. ${remaining.toFixed(3)} KM still pending.`
            : `Colour Entry saved. Colouring complete.`;

        return {
            success: true,
            message: msg,
            data: {
                history: historyResult.rows,
                fid: newFid,
                balance_length: remaining,
                is_done: remaining === 0,
                bobbin_locked: bobbinLocked,
                lock_reason: bobbinLocked ? bobbinLock.rows[0].lock_reason : null
            }
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
};


export const getJobCardsS = async () => {
    const result = await pool.query(
        `SELECT
            col_jcard_no,
            COUNT(*)::int AS total,
            SUM(CASE WHEN is_done::text = 'true' OR is_done::text = '1' THEN 1 ELSE 0 END)::int AS completed,
            SUM(CASE WHEN is_done::text != 'true' AND is_done::text != '1' OR is_done IS NULL THEN 1 ELSE 0 END)::int AS pending
         FROM fg_color
         WHERE col_jcard_no IS NOT NULL AND col_jcard_no::text != ''
         GROUP BY col_jcard_no
         ORDER BY MAX(created_at) DESC`
    );

    return { success: true, data: result.rows };
};

export const getJobCardBobbinsS = async (col_jcard_no) => {
    const result = await pool.query(
        `SELECT
            fg_color_id, bobbin_no, bobbin_fid, current_color, require_color,
            total_length, balance_length, is_done, request_by, "date", created_at, remark
         FROM fg_color
         WHERE col_jcard_no = $1
         ORDER BY created_at ASC`,
        [col_jcard_no]
    );

    return { success: true, data: result.rows };
};
